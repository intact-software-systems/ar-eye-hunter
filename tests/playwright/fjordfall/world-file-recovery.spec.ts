import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { failDatabaseOpen } from './fail-database-open.ts';
import { button, worldFile } from './studio-controls.ts';
import { chooseWorldFile } from './worlds-controls.ts';

test('export unsaved edits from Worlds without scrolling and import them after reload', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Worlds').click();
    await failDatabaseOpen(page, 'fjordfall', 'always');
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('Coral Cove');
    await name.blur();
    await expect(button(page, 'Import')).toBeDisabled();
    await button(page, 'Close').click();
    await expect(button(page, 'Retry')).toBeVisible();
    await button(page, 'Worlds').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).not.toContainText('Saved in this browser');
    await expect(dialog).toContainText(/not saved/i);
    await expect(button(page, 'Export')).toBeInViewport({ ratio: 1, timeout: 2500 });
    await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeInViewport({
        ratio: 1,
        timeout: 2500
    });
    const size = await button(page, 'Export').evaluate((button) => getComputedStyle(button).fontSize);
    expect(parseFloat(size)).toBeGreaterThanOrEqual(12);
    const download = page.waitForEvent('download');
    await button(page, 'Export').click();
    const file = await download;
    // Linux WebKit replaces spaces in suggested download names with underscores.
    const filename = browserName === 'webkit' && process.platform === 'linux' ? 'Coral_Cove' : 'Coral Cove';
    expect(file.suggestedFilename()).toBe(filename + '.fjordfall.json');
    const path = await file.path();
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ name: 'Coral Cove' });

    await page.reload();
    await button(page, 'Worlds').click();
    await (await chooseWorldFile(page)).setFiles(path);
    await expect(button(page, 'Worlds')).toContainText('Coral Cove');
});

test('a damaged world shows its filename and allows retry without replacing the saved world', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('Safe harbour');
    await name.blur();
    await expect(button(page, 'Import')).toBeEnabled();

    const filename = 'FjordfallCoralCoveDecemberBackupWithAnExtraLongName.fjordfall.json';
    const dialog = page.getByRole('dialog');
    await (await chooseWorldFile(page)).setFiles({
        name: filename,
        mimeType: 'application/json',
        buffer: Buffer.from('{')
    });
    await expect(dialog).toContainText('Cannot read this world file.');
    await expect(dialog.getByText(filename)).toBeInViewport();
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);

    await (await chooseWorldFile(page)).setFiles({
        name: filename,
        mimeType: 'application/json',
        buffer: Buffer.from('{}')
    });
    await expect(dialog).toContainText('Invalid world');
    await expect(name).toHaveValue('Safe harbour');
    await button(page, 'Close').click();
    await button(page, 'Worlds').click();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await page.reload();
    await expect(button(page, 'Worlds')).toContainText('Safe harbour');
});

for (const outcome of ['valid', 'damaged']) {
    test(`dismissing Worlds discards a late ${outcome} import`, async ({ page }) => {
        await page.goto('/#studio');
        const { file } = await worldFile(page);
        const name = page.getByLabel('Name', { exact: true });
        await name.fill('Safe harbour');
        await name.blur();
        await expect(button(page, 'Import')).toBeEnabled();

        await page.evaluate(() => {
            const read = File.prototype.text;
            File.prototype.text = async function () {
                const contents = await read.call(this);
                document.documentElement.dataset.read = 'pending';
                await new Promise<void>((resolve) => {
                    window.addEventListener('release-file', () => resolve(), { once: true });
                });
                return contents;
            };
        });
        await (await chooseWorldFile(page)).setFiles({
            name: 'Slow.json',
            mimeType: 'application/json',
            buffer: outcome === 'valid' ? await readFile(file) : Buffer.from('{')
        });
        await expect(page.locator('html')).toHaveAttribute('data-read', 'pending');
        if (outcome === 'valid') {
            await page.keyboard.press('Escape');
        }
        else {
            await button(page, 'Close').click();
        }
        await button(page, 'Worlds').click();
        await page.evaluate(async () => {
            window.dispatchEvent(new Event('release-file'));
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        });

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await expect(name).toHaveValue('Safe harbour');
        await page.reload();
        await expect(button(page, 'Worlds')).toContainText('Safe harbour');
    });
}
