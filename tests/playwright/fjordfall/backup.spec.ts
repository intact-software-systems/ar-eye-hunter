import { expect, test, type Page } from '@playwright/test';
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
    await button(recipient, 'Cancel restore').click();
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
