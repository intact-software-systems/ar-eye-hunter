import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, changePlaySpeed, picture } from './studio-controls.ts';

test('frame a swimming fish, save the exact preview and resume from freeze', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Follow fish'
        ]
    ) {
        await button(page, name).click();
    }
    await changePlaySpeed(page, '0');
    const photo = button(page, 'Photo mode');
    await expect(photo).toBeVisible({ timeout: 1200 });
    await photo.click();
    const preview = page.getByLabel('Photo preview');
    await expect(preview).toBeVisible();
    const original = await preview.evaluate((node: HTMLCanvasElement) => node.toDataURL());
    expect(await page.evaluate(hasDrawingAndWater, { bytes: original.split(',')[1], drawing: 'trout' as const })).toBe(
        true
    );
    const shape = page.getByLabel('Frame shape');
    expect((await shape.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await shape.selectOption('Square');
    await picture(page, 'photo-mode');
    const zoom = page.getByLabel('Photo zoom');
    await zoom.press('ArrowRight');
    const changed = await preview.evaluate((node: HTMLCanvasElement) => node.toDataURL());
    expect(changed === original).toBe(false);
    await page.getByLabel('Horizontal position').press('End');
    const framed = await preview.evaluate((node: HTMLCanvasElement) => node.toDataURL());
    expect(changed === framed).toBe(false);
    const download = page.waitForEvent('download');
    await button(page, 'Save PNG').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.png$/);
    const bytes = await readFile(await file.path());
    expect(bytes.readUInt32BE(16)).toBe(bytes.readUInt32BE(20));
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.equals(Buffer.from(framed.split(',')[1], 'base64'))).toBe(true);
    await button(page, 'Reset framing').click();
    expect(await preview.evaluate((node: HTMLCanvasElement, url) => node.toDataURL() === url, original)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(photo).toBeFocused();
    await photo.click();
    if (test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(button(page, 'Save PNG')).toBeInViewport({ ratio: 1, timeout: 1500 });
        await expect(preview).toBeInViewport({ ratio: .95 });
    }
    await preview.evaluate((node: HTMLCanvasElement) => {
        node.toBlob = () => {
            throw new DOMException('Photo unavailable', 'SecurityError');
        };
    });
    await button(page, 'Save PNG').click();
    await expect(page.getByRole('alert')).toContainText('Cannot save', { timeout: 1200 });
    await button(page, 'Back to freeze').click();
    await photo.click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(button(page, 'Save PNG')).toBeEnabled();
    await preview.evaluate((node: HTMLCanvasElement) => {
        const encode = node.toBlob.bind(node);
        node.toBlob = (done) => document.addEventListener('finish-photo', () => encode(done), { once: true });
    });
    await button(page, 'Save PNG').click();
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    await expect(button(page, 'Return to shore')).toBeVisible();
    const pending = page.waitForEvent('download', { timeout: 2500 });
    await page.evaluate(() => document.dispatchEvent(new Event('finish-photo')));
    expect((await pending).suggestedFilename()).toMatch(/\.png$/);
});
