import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawInQuickWorld,
    picture,
    worldFile
} from './studio-controls.ts';

async function island(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Worlds').click();
}
async function star(page: Page, label: string) {
    const toggle = button(page, 'Favourite ' + label);
    await expect(toggle).toBeEnabled({ timeout: 2000 });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}
test('save a favourite by identity, rename it and remove it without changing the project', async ({ page }) => {
    await island(page);
    await star(page, 'Archipelago · 1');
    await expect(button(page, 'Archipelago · 0 objects · 1')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Trout Bay');
    await page.getByRole('textbox', { name: 'Name', exact: true }).blur();
    await expect(button(page, 'Favourite Trout Bay · 1')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'Favourites').click();
    const saved = button(page, 'Trout Bay · 0 objects');
    await expect(saved).toBeInViewport();
    await expect(button(page, 'Archipelago')).toHaveCount(0);
    await expect(button(page, 'Favourite Trout Bay · 0 objects')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'favourite-worlds');
    await saved.click();
    const before = (await worldFile(page)).world;
    await button(page, 'Favourite worlds').click();
    await button(page, 'Favourite Trout Bay · 1').click();
    await expect(page.getByText('No favourite worlds yet.')).toBeVisible();
    await button(page, 'Close').click();
    await page.reload();
    const after = (await worldFile(page)).world;
    expect(after).toEqual(before);
    await expect(button(page, 'Favourite Trout Bay · 1')).toHaveAttribute('aria-pressed', 'false');
});

test('release a fish into an existing favourite island while a favourite without water stays unavailable', async ({ page }) => {
    await island(page);
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'My worlds').click();
    await star(page, 'Archipelago · 0 objects');
    await button(page, 'All worlds').click();
    await button(page, 'Blank world').click();
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Swim').click();
    await button(page, 'Choose world').click();
    await star(page, 'This world · Blank world');
    await button(page, 'Favourites').click();
    const dry = button(page, 'This world · Blank world');
    await expect(dry).toContainText('No clear water');
    await expect(dry).toBeDisabled();
    const target = button(page, 'Archipelago · 0 objects');
    await expect(target).toBeEnabled();
    await expect(page.getByLabel('Swimming preview')).toBeInViewport();
    await picture(page, 'favourite-release');
    await target.click();
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    await expect(button(page, 'Favourite Archipelago · 1')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Blank world · 0 objects · 2').click();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});

test('keep worlds available and explain when a star is only saved for this session', async ({ page }) => {
    await page.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, version) {
            if (name.includes('fjordfall-world-favourites')) {
                throw Error('Unavailable');
            }
            return open.call(this, name, version);
        };
    });
    await island(page);
    await star(page, 'Archipelago · 1');
    await expect(page.getByText('World favourites are temporary on this device.')).toBeVisible();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'Favourites').click();
    await button(page, 'Archipelago · 0 objects').click();
    await expect(button(page, 'Worlds')).toContainText('Archipelago');
});

test('find the star from the empty favourites list and keep same-named saves separate', async ({ page }) => {
    await island(page);
    await button(page, 'New world').click();
    await button(page, 'Worlds').click();
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Archipelago');
    await name.blur();
    await button(page, 'Favourite worlds').click();
    await button(page, 'Show all saved worlds').click({ timeout: 1500 });
    await star(page, 'Archipelago · 2');
    await expect(button(page, 'Favourite Archipelago · 1')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Favourite worlds').click();
    await expect(button(page, 'Archipelago · 0 objects · 1')).toHaveCount(0);
    await button(page, 'Archipelago · 0 objects · 2').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
});

test('open a favourite in a short landscape launch picker and cancel without placing', async ({ page }) => {
    await island(page);
    await star(page, 'Archipelago · 1');
    await button(page, 'Close').click();
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…', 'Boat']) {
        await button(page, name).click();
    }
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'Favourites').click();
    await button(page, 'Archipelago · 0 objects').click({ timeout: 2500 });
    await expect(page.getByLabel('Boat placement preview')).toBeVisible();
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});

test('keyboard focus stays on the star and returns to the filter if its card disappears', async ({ page }) => {
    await island(page);
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'My worlds').click();
    const star = button(page, 'Favourite Archipelago · 0 objects');
    await star.press('Space');
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(star).toBeFocused({ timeout: 1000 });
    const filter = button(page, 'Favourites');
    await filter.click();
    await star.press('Enter');
    await expect(star).toHaveCount(0);
    await expect(filter).toBeFocused({ timeout: 1000 });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Choose world')).toBeFocused();
});

test('removing the last star in Worlds leaves focus on the favourites toggle', async ({ page }) => {
    await island(page);
    await star(page, 'Archipelago · 1');
    const filter = button(page, 'Favourite worlds');
    await filter.click();
    await button(page, 'Favourite Archipelago · 1').press('Enter');
    await expect(page.getByText('No favourite worlds yet.')).toBeVisible();
    await expect(filter).toBeFocused({ timeout: 1000 });
});
