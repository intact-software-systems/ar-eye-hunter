import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('Fjordfall starts with Pip and keeps visibility separate from play and exported work', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    const choice = page.getByRole('checkbox', { name: 'Meet residents' });
    await expect(choice).toBeChecked();
    await button(page, 'Fjordfall').scrollIntoViewIfNeeded();
    await expect(choice).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Fjordfall')).toBeInViewport({ ratio: 1 });
    await picture(page, 'choice');
    await button(page, 'Fjordfall').press('Enter');
    const hide = button(page, 'Hide residents');
    const show = button(page, 'Show residents');
    await button(page, 'Play menu').click();
    await hide.scrollIntoViewIfNeeded();
    await expect(hide).toBeInViewport({ ratio: 1 });
    for (const control of [button(page, 'Mute'), button(page, 'Close')]) {
        await expect(control).toBeInViewport({ ratio: .99 });
    }
    await picture(page, 'playing');
    const speed = page.getByLabel('Play speed');
    await speed.selectOption('0.25');
    await button(page, 'Play menu').click();
    await hide.press('Enter');
    await expect(show).toBeEnabled();
    await expect(speed).toHaveValue('0.25');
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Play menu').click();
    await show.click();
    await expect(hide).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    const { file, world } = await worldFile(page);
    expect(world.objects).toEqual([]);
    await page.getByLabel('Import world').setInputFiles(file);
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await button(page, 'Play menu').click();
    await expect(page.getByRole('button', { name: /residents/ })).toHaveCount(0);
});

test('device choice applies across Quick landscapes and leaves Blank world empty', async ({ page }) => {
    await page.goto('/');
    const choice = page.getByRole('checkbox', { name: 'Meet residents' });
    await button(page, 'Choose world').click();
    await choice.uncheck();
    await expect(choice).toBeEnabled();
    await button(page, 'Design your world').click();
    await expect(choice).toHaveCount(0);
    await page.reload();
    await button(page, 'Choose world').click();
    await expect(choice).not.toBeChecked();
    await expect(button(page, 'Sky Islands')).toHaveAccessibleDescription('');
    await button(page, 'Sky Islands').click();
    await button(page, 'Play menu').click();
    await button(page, 'Show residents').click();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await expect(choice).not.toBeChecked();
    await button(page, 'Blank world').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await button(page, 'Play menu').click();
    await expect(page.getByRole('button', { name: /residents/ })).toHaveCount(0);
});

test('temporary choices survive switching worlds when local preference storage is blocked', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-residents')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await expect(page.getByText('Choice for this session only')).toBeVisible();
    await button(page, 'Fjordfall').click();
    await button(page, 'Play menu').click();
    await button(page, 'Hide residents').click();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'My worlds').click();
    await expect(page.getByLabel('Meet residents')).toHaveCount(0);
    await button(page, 'All worlds').click();
    await button(page, 'Fjordfall').click();
    await button(page, 'Play menu').click();
    await button(page, 'Hide residents').waitFor();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Continue')).toContainText('Fjordfall 2');
    await button(page, 'Open Fjordfall').click();
    await button(page, 'Enter world').click();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeVisible();
});
