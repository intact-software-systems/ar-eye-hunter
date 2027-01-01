import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button } from './studio-controls.ts';

test.use({ reducedMotion: 'reduce' });

test('a keyboard press is visible with focus intact and activates on release', async ({ page }) => {
    await page.goto('/');
    const start = button(page, 'Start drawing');
    await start.focus();
    await page.keyboard.down('Shift');
    await page.keyboard.up('Shift');
    await expect(start).not.toHaveCSS('outline-style', 'none');
    const focused = await start.screenshot();
    await page.keyboard.down('Space');
    await expect(start).not.toHaveCSS('outline-style', 'none');
    expect(await start.screenshot()).not.toEqual(focused);
    await page.keyboard.up('Space');
    await expect(button(page, 'Draw mine')).toBeVisible();
});

test('world save feedback follows the write through failure and retry', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await expect(button(page, 'Import')).toBeEnabled();
    await page.evaluate(holdWorldSave, false);
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('Moonrise');
    await name.blur();
    await expect(page.getByRole('dialog').getByRole('status').filter({ hasText: /Saving/ })).toBeVisible();
    await button(page, 'Close').click();
    const header = page.getByRole('banner');
    await expect(header.getByRole('status')).toContainText('Saving');
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(header.getByRole('alert')).toContainText(/failed|not saved/i);
    await button(page, 'Retry').click();
    await expect(header.getByRole('status')).toContainText('Saved');
    await page.reload();
    await expect(button(page, 'Worlds')).toContainText('Moonrise');
});

for (const workshop of [false, true]) {
    test('muted launch failure and pending retry in ' + (workshop ? 'Play in world' : 'Create'), async ({ page }) => {
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
        await expect(page.getByText('Sound saved on this device.')).toBeVisible();
        await button(page, 'Close').click();
        const notes = await page.evaluateHandle(() => {
            const starts: number[] = [];
            const start = OscillatorNode.prototype.start;
            OscillatorNode.prototype.start = function (when) {
                starts.push(this.frequency.value);
                start.call(this, when);
            };
            return starts;
        });
        for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
            await button(page, name).click();
        }
        if (workshop) {
            await button(page, 'Play in world').click();
        }
        else {
            await button(page, 'Powers').click();
        }
        const launch = workshop
            ? button(page, 'Fly now')
            : page.getByRole('button', { name: /Save & fly copy.*Fjordfall/ });
        const surface = workshop ? page.getByRole('dialog') : page;
        await expect(launch).toBeEnabled();
        await failDatabaseOpen(page, 'fjordfall', 'once');
        await launch.click();
        const failure = surface.getByRole('alert').filter({ hasText: /could not save.*copy/i });
        await expect(failure).toBeInViewport();
        await page.evaluate(holdWorldSave, false);
        await launch.click();
        await expect(failure).toHaveCount(0);
        await expect(surface.getByRole('status').filter({ hasText: /saving.*copy.*launch/i })).toBeInViewport();
        await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
        await expect(button(page, 'Exit Creation 1')).toBeVisible();
        expect(await notes.evaluate((starts) => starts)).toEqual([]);
        await notes.dispose();
    });
}

for (const theme of ['Light', 'Dark', 'High contrast']) {
    test('Ideas clears navigation on short screens in ' + theme, async ({ page }) => {
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Interface theme').selectOption(theme);
        await button(page, 'Close').click();
        await button(page, 'Start drawing').click();
        await button(page, 'More tools').click();
        const more = button(page, 'Ideas');
        for (const [width, height] of [[320, 480], [320, 520], [480, 320], [568, 320]]) {
            await page.setViewportSize({ width, height });
            await expect(more).toBeInViewport({ ratio: 1, timeout: 2000 });
            const box = (await more.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            const navigation = (await page.getByRole('banner').getByRole('navigation').boundingBox())!;
            // Navigation sits below the paper in portrait and above it in landscape.
            expect(box.y + box.height <= navigation.y || navigation.y + navigation.height <= box.y).toBe(true);
            const layers = (await button(page, 'Layers').boundingBox())!;
            expect(box.y + box.height <= layers.y || box.x + box.width <= layers.x).toBe(true);
            await more.click();
            await expect(button(page, 'Use starter')).toBeVisible();
            await button(page, 'Cancel').click();
        }
    });
}

test('a failed launch stays out of editors that report their own errors', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Play in world' });
    const failure = dialog.getByRole('alert').filter({ hasText: /could not save.*copy/i });
    await expect(button(page, 'Fly now')).toBeEnabled();
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await button(page, 'Fly now').click();
    await expect(failure).toBeVisible();
    for (const name of ['Face', 'Fly', 'Swim']) {
        await dialog.getByRole('button', { name, exact: true }).click();
        if (name === 'Swim') {
            await button(page, 'Add fin').click();
        }
        await expect.soft(failure).toHaveCount(0, { timeout: 800 });
        await button(page, 'Back').click();
    }
});
