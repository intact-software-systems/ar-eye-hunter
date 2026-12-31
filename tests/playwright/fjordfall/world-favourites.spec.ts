import {
    expect,
    test,
    type Locator,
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
    await star(page, 'Archipelago');
    await expect(button(page, 'Current world · Archipelago · 0 objects')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Trout Bay');
    await page.getByRole('textbox', { name: 'Name', exact: true }).blur();
    await expect(button(page, 'Favourite Trout Bay')).toHaveAttribute('aria-pressed', 'true');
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
    await button(page, 'Favourite Trout Bay').click();
    await expect(page.getByText('No favourite worlds yet.')).toBeVisible();
    await button(page, 'Close').click();
    await page.reload();
    const after = (await worldFile(page)).world;
    expect(after).toEqual(before);
    await expect(button(page, 'Favourite Trout Bay')).toHaveAttribute('aria-pressed', 'false');
});

test('release a fish into an existing favourite island while a favourite without water stays unavailable', async ({ page }) => {
    await island(page);
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await button(page, 'My worlds').click();
    await star(page, 'Archipelago · 0 objects');
    await button(page, 'All worlds').click();
    await button(page, 'Blank world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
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
    await expect(button(page, 'Favourite Archipelago')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Blank world · 0 objects').click();
    await expect(button(page, 'Play in world')).toBeVisible();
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
    await star(page, 'Archipelago');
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
    const islands = page.getByRole('button', { name: /^(Current world · )?Save .*Archipelago · 0 objects$/ });
    await expect(islands).toHaveCount(2);
    const [current, previous] = await islands.allInnerTexts();
    expect(current).toContain('Current world');
    expect(current).not.toContain(previous);
    await expect(button(page, current)).toBeInViewport();
    await expect(button(page, previous)).toBeInViewport();
    await star(page, previous.replace(' · 0 objects', ''));
    await button(page, 'Favourite worlds').click();
    await expect(islands).toHaveCount(1);
    await button(page, previous).click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
});

test('open a favourite in a short landscape launch picker and cancel without placing', async ({ page }) => {
    await island(page);
    await star(page, 'Archipelago');
    await button(page, 'Close').click();
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Launch as…', 'Boat']) {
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
    await star(page, 'Archipelago');
    const filter = button(page, 'Favourite worlds');
    await filter.click();
    await button(page, 'Favourite Archipelago').press('Enter');
    await expect(page.getByText('No favourite worlds yet.')).toBeVisible();
    await expect(filter).toBeFocused({ timeout: 1000 });
});

test('reopen identical drawings offline by the same visible save label after recents reorder', async ({ page, context, hasTouch }) => {
    async function activate(control: Locator) {
        if (hasTouch) {
            await control.tap();
        }
        else {
            await control.click();
        }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    const originals = [];
    for (let index = 0; index < 2; index++) {
        if (index) {
            await button(page, 'New world').click();
        }
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await button(page, 'Make 3D').click();
        await expect(button(page, 'Saved')).toBeVisible();
        originals.push((await worldFile(page)).world);
    }
    const [older, newer] = originals;
    expect(older.id).not.toBe(newer.id);
    expect(older.name).toBe(newer.name);
    expect(older.sketch).toEqual(newer.sketch);
    await button(page, 'Home').click();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();

    const projects = page.getByRole('region', { name: 'Recent projects' }).getByRole('button');
    await expect(projects).toHaveCount(1);
    const resume = button(page, 'Continue');
    const recent = await resume.locator('bdi').last().innerText();
    const previous = await projects.locator('bdi').innerText();
    await expect(projects).toHaveAccessibleDescription('On paper');
    expect(previous).not.toBe(recent);
    expect(previous).not.toContain(older.id);
    await expect(projects).toHaveAccessibleName('Open ' + previous);
    await activate(projects);
    expect((await worldFile(page)).world).toEqual(older);
    await button(page, 'Home').click();
    await expect(resume).toContainText(previous);
    await expect(projects).toHaveAccessibleName('Open ' + recent);

    await activate(button(page, 'Choose world'));
    const saves = page.getByRole('region', { name: 'My worlds' });
    const current = saves.getByRole('button').filter({ hasText: 'Current world' });
    await expect(current).toContainText(previous);
    const other = saves.getByRole('button').filter({ hasText: recent });
    const landscape = button(page, 'Highlands');
    await expect(landscape).toBeVisible();
    const target = await other.boundingBox();
    const highlands = await landscape.boundingBox();
    expect(target && highlands && target.y < highlands.y).toBe(true);
    await activate(other);
    expect((await worldFile(page)).world).toEqual(newer);

    const editorSaves = page.getByRole('region', { name: 'Recent worlds' });
    const selected = editorSaves.getByRole('button').filter({ hasText: recent });
    await expect(selected).toContainText('Current world');
    await expect(selected).toBeDisabled();
    const earlier = editorSaves.getByRole('button').filter({ hasText: previous });
    await expect(earlier).toBeInViewport({ ratio: 1 });
    await activate(earlier);
    expect((await worldFile(page)).world).toEqual(older);
});
