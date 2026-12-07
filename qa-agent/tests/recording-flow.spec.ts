import { test, expect } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Regression: a partial transcript arriving mid-recording used to switch the
 * page to the results view, unmounting the recorder (Stop button vanished, mic
 * kept running, tail of the clip lost). Uses a fake mic + mocked /api/transcribe.
 */
function makeToneWav(seconds: number, rate = 16000): string {
    const n = seconds * rate;
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
    const file = path.join(os.tmpdir(), `qa-tone-${seconds}s.wav`);
    fs.writeFileSync(file, buf);
    return file;
}

const wav = makeToneWav(12);

test.use({
    permissions: ['microphone'],
    launchOptions: {
        args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-audio-capture=${wav}%noloop`,
        ],
    },
});

test('recorder stays mounted through partial results and sends the whole clip', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'fake media flags are Chromium-only');

    let calls = 0;
    await page.route('**/api/transcribe**', async (route) => {
        const n = calls++;
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ transcript: `seg${n}`, detected_language_code: 'hi-IN', metrics: { provider_ms: 1, route_ms: 1 } }),
        });
    });

    await page.goto('/');
    await page.getByTestId('record-button').click();

    // Record past the first 4s flush, whose partial result used to unmount the recorder.
    await page.waitForTimeout(7000);
    const stop = page.getByText(/^STOP$|^Stop Recording$/i).first();
    await expect(stop).toBeVisible();
    await stop.click();

    const canvas = page.getByTestId('transcription-canvas');
    await expect(canvas).toBeVisible({ timeout: 20000 });
    await expect(canvas).toHaveValue(/seg0 seg1/);
    expect(calls).toBeGreaterThanOrEqual(2);
});
