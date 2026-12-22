import { expect, test, type Page } from '@playwright/test';
import { renderSVG } from 'uqr';

import { checkersTitle, createInvitation, play, register } from '../players.ts';

async function installCamera(page: Page, mode: 'ready' | 'deny' | 'delay') {
    await page.addInitScript((mode) => {
        Object.defineProperty(window, 'BarcodeDetector', {
            value: class {
                detect() {
                    throw new Error('Unsupported format');
                }
            }
        });
        const frame = document.createElement('canvas');
        frame.width = frame.height = 512;
        const camera = async () => {
            document.body.dataset.camera = 'requested';
            if (mode === 'deny') {
                throw new DOMException('Permission denied', 'NotAllowedError');
            }
            if (mode === 'delay') {
                await new Promise((resolve) => window.addEventListener('grant', resolve, { once: true }));
            }
            const stream = frame.captureStream(10);
            const track = stream.getVideoTracks()[0];
            window.addEventListener('inspect-camera', () => {
                document.body.dataset.camera = track.readyState;
            });
            return stream;
        };
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: camera });
        window.addEventListener('qr-frame', (event) => {
            const image = new Image();
            image.onload = () => {
                frame.getContext('2d')!.drawImage(image, 0, 0, frame.width, frame.height);
            };
            if (event instanceof CustomEvent) {
                image.src = event.detail;
            }
        });
    }, mode);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(page.locator('body')).not.toHaveAttribute('data-camera', 'requested');
    await page.getByRole('button', { name: 'Scan QR code' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-camera', 'requested');
}

async function showCode(page: Page, link: string) {
    const image = 'data:image/svg+xml,' + encodeURIComponent(renderSVG(link, { border: 4 }));
    await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('qr-frame', { detail })), image);
}

async function expectCameraStopped(page: Page) {
    await expect.poll(() =>
        page.evaluate(() => {
            window.dispatchEvent(new Event('inspect-camera'));
            return document.body.dataset.camera;
        })
    ).toBe('ended');
}

test('camera rejects unrelated codes, then fills the table link without joining', async ({ browser, page }) => {
    const host = await browser.newPage();
    const { link, code } = await createInvitation(host, checkersTitle);
    await installCamera(page, 'ready');
    await showCode(page, 'https://example.org/');
    await expect(page.getByRole('status')).toContainText(/different QR/);
    await showCode(page, link);
    await expectCameraStopped(page);
    await register(page);
    expect(await page.getByLabel('Table link').inputValue() === link).toBe(true);
    await expect(page.getByLabel('Join code')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Join table' })).toBeVisible();
    await host.getByRole('button', { name: 'Ready' }).click();
    await page.getByLabel('Join code').fill(code);
    await page.getByRole('button', { name: 'Join table' }).click();
    await page.getByRole('button', { name: 'Ready' }).click();
    await play(host, ['a3', 'b4']);
    await expect(page.getByRole('listitem')).toHaveText(['a3–b4']);
    await host.close();
});

test('blocked camera offers manual joining', async ({ page }) => {
    await installCamera(page, 'deny');
    await expect(page.getByRole('alert')).toContainText(/camera/i);
    await page.getByRole('button', { name: 'Paste link' }).click();
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
});

test('cancelling a permission request releases a late camera grant', async ({ page }) => {
    await installCamera(page, 'delay');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('grant')));
    await expectCameraStopped(page);
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

test('backgrounding the scanner releases the camera until explicit retry', async ({ page }) => {
    await installCamera(page, 'ready');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectCameraStopped(page);
    await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-camera', 'requested');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expectCameraStopped(page);
});
