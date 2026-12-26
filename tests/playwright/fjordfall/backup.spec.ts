import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function library(page: Page) {
    if (page.url() === 'about:blank') {
        await page.goto('/#studio');
    }
    else {
        await page.reload();
    }
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
}

test('back up a library and preview its history on a fresh device before restoring', async ({ page, browser, baseURL }) => {
    await library(page);
    await page.getByLabel('Save in folder').fill('Reef');
    await button(page, 'Save world').click();
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions', { exact: true })).toBeVisible();
    const backup = button(page, 'Back up library');
    await expect(backup).toBeEnabled({ timeout: 1500 });
    const download = page.waitForEvent('download');
    await backup.click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('fjordfall-library.json');
    const file = test.info().outputPath(saved.suggestedFilename());
    await saved.saveAs(file);
    const recipient = await browser.newPage({ baseURL, viewport: page.viewportSize()! });
    await library(recipient);
    const upload = recipient.getByLabel('Restore library backup');
    await upload.setInputFiles(file);
    const preview = recipient.getByRole('region', { name: 'Review backup' });
    await expect(preview).toContainText('2 new versions');
    await expect(preview).toContainText('Reef');
    await expect(upload).not.toBeVisible();
    await expect(button(recipient, 'Open a copy')).toHaveCount(0);
    await button(recipient, 'Cancel restore').press('Enter');
    await expect(upload).toBeFocused();
    await expect(preview).toHaveCount(0);
    await upload.setInputFiles(file);
    await button(recipient, 'Restore versions').scrollIntoViewIfNeeded();
    await picture(recipient, 'library-backup');
    await button(recipient, 'Restore versions').click();
    await expect(recipient.getByText('Restored 2 versions to My library.')).toBeVisible();
    await expect(recipient.getByText('2 versions', { exact: true })).toBeVisible();
    await library(recipient);
    await expect(recipient.getByText('2 versions', { exact: true })).toBeVisible();
    await upload.setInputFiles(file);
    await expect(preview).toContainText('2 already here');
    await expect(button(recipient, 'Restore versions')).toBeDisabled();
    await recipient.close();
});

test('identify conflicts before choosing to keep either or both histories', async ({ page }) => {
    await library(page);
    const upload = page.getByLabel('Restore library backup');
    const { createWorld } = await import('../../../apps/fjordfall/src/world/fjord-world.ts');
    const version = { format: 1, id: 'fish', folder: 'Bay', kind: 'World', parent: '', world: createWorld('source') };
    const send = (description: string) =>
        upload.setInputFiles({
            name: 'bay.json',
            mimeType: 'application/json',
            buffer: Buffer.from(
                JSON.stringify({ format: 'fjordfall-library-1', versions: [{ ...version, description }] })
            )
        });
    await send('Before');
    await button(page, 'Restore versions').click();
    await expect(page.getByText('Restored 1 version to My library.')).toBeVisible();
    await expect(button(page, 'Open a copy')).toHaveCount(1);
    await send('After');
    const review = page.getByRole('region', { name: 'Review backup' });
    await expect(review.getByRole('listitem')).toContainText('Separate copy');
    await expect(review).toContainText('bay.json');
    await button(page, 'Keep local').click();
    await expect(page.getByText('Kept local versions. Nothing added.')).toBeVisible();
    await expect(upload).toBeEnabled();
    await expect(button(page, 'Open a copy')).toHaveCount(1);
    await send('After');
    await button(page, 'Keep both').click();
    await expect(button(page, 'Open a copy')).toHaveCount(2);
    await send('After');
    await expect(review).toContainText('1 already here');
    await button(page, 'Cancel restore').click();
    await upload.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(review).toHaveCount(0);
    await expect(page.getByText(/Invalid library backup/)).toBeVisible();
    await expect(button(page, 'Open a copy')).toHaveCount(2);
});

test('close My library during a file read without importing a late copy or blocking the next visit', async ({ page }) => {
    await library(page);
    await button(page, 'Save world').click();
    const download = page.waitForEvent('download');
    await button(page, 'Export library file').click();
    const file = await (await download).path();

    await page.evaluate(() => {
        const read = File.prototype.text;
        File.prototype.text = async function () {
            File.prototype.text = read;
            const contents = await read.call(this);
            document.documentElement.dataset.read = 'pending';
            await new Promise<void>((resolve) => {
                window.addEventListener('release-file', () => resolve(), { once: true });
            });
            return contents;
        };
    });
    const upload = page.getByLabel('Import library file');
    await upload.setInputFiles(file);
    await expect(page.locator('html')).toHaveAttribute('data-read', 'pending');
    await button(page, 'Close').click();
    await button(page, 'Worlds').click();
    await expect.soft(upload).toBeEnabled({ timeout: 2000 });
    await page.evaluate(() => window.dispatchEvent(new Event('release-file')));
    await expect(upload).toBeEnabled();
    await library(page);
    await expect(button(page, 'Open a copy')).toHaveCount(1);
});

test('recover from damaged files on a narrow screen without losing saved versions', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await library(page);
    await button(page, 'Save world').click();
    await expect(button(page, 'Open a copy')).toHaveCount(1);
    const dialog = page.getByRole('dialog');
    const transfer = button(page, 'Transfer between devices');
    await transfer.press('Enter');
    await button(page, 'Cancel transfer').press('Enter');
    await expect.soft(transfer).toBeFocused();

    for (const label of ['Restore library backup', 'Import library file']) {
        const upload = page.getByLabel(label);
        const name = label.replaceAll(' ', '') + 'FromTheOtherDeviceInTheLivingRoomDecember2026.json';
        const chooser = page.waitForEvent('filechooser');
        await upload.press('Enter');
        await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from('{') });
        const alert = dialog.getByRole('alert');
        await expect.soft(alert).toContainText(name);
        await expect.soft(alert).toContainText(/choose another/i);
        await expect.soft(alert).toBeInViewport();
        await expect(upload).toBeEnabled();
        expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        await expect(button(page, 'Open a copy')).toHaveCount(1);
        await button(page, 'Close').click();
        await button(page, 'Worlds').click();
        await expect(upload).toBeEnabled();
        await expect(dialog.getByText(name, { exact: false })).toHaveCount(0);
    }
    await library(page);
    await expect(button(page, 'Open a copy')).toHaveCount(1);
});
