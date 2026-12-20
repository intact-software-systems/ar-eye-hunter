import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import {
    button,
    hasDrawingAndWater,
    picture,
    worldFile
} from './studio-controls.ts';

async function openLibrary(page: Page) {
    await button(page, 'Worlds').click();
    if (!await page.getByLabel('Import library file').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
}

async function readVersion(page: Page, card: Locator) {
    const download = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Export library file' }).click();
    return readFile(await (await download).path(), 'utf8');
}

test('drive a saved creation and return to a different draft without changing either', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (
        const action of [
            'Try the trout',
            'Make 3D',
            'Place in world',
            'Place',
            'Edit tools',
            'Drive',
            'Try Drive',
            'Keep ability'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('Road trout');
    await button(page, 'Save creation').click();
    const card = page.getByRole('article').filter({ hasText: 'Road trout' });
    const source = await readVersion(page, card);
    await button(page, 'New world').click();
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Swimmer');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    const before = await worldFile(page);
    await button(page, 'Close').click();
    await openLibrary(page);
    const play = card.getByRole('button', { name: 'Try a copy', exact: true });
    await expect(play).toBeEnabled();
    await play.press('Enter');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Back').click();
    await expect(name).toHaveValue('Swimmer');
    expect((await worldFile(page)).world).toEqual(before.world);
    await button(page, 'Close').click();
    await openLibrary(page);
    expect(await readVersion(page, card)).toBe(source);
});

test('editing a copy, duplicating and placing preserve the original creation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('River');
    await button(page, 'Save creation').click();
    const card = page.getByRole('article').filter({ has: page.getByText('River', { exact: true }) });
    const source = await readVersion(page, card);
    const edit = card.getByRole('button', { name: 'Edit a copy' });
    await expect(edit).toBeEnabled();
    await page.setViewportSize({ width: 480, height: 320 });
    await edit.click();
    await expect(page.getByRole('alert')).toContainText('Finish your current drawing');
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: .98, timeout: 2000 });
    await button(page, 'New world').click();
    await openLibrary(page);
    await edit.click();
    const name = page.getByLabel('Object name');
    await expect(name).toHaveValue('Creation 1');
    await name.fill('Sunset');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await card.getByRole('button', { name: 'Duplicate in library' }).click();
    await expect(page.getByText('River copy', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Place a copy' }).click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await openLibrary(page);
    expect(await readVersion(page, card)).toBe(source);
});

test('Back returns focus to the working draft tried from Home', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    const trial = button(page, 'Try a copy');
    await trial.press('Enter');
    await button(page, 'Back').click();
    await expect(trial).toBeFocused();
    await expect(button(page, 'Edit autosaved copy')).toBeEnabled();
});

test('Back returns to the same saved draft in both open and compact Home libraries', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('Cloud');
    await button(page, 'Save draft').click();
    await expect(page.getByText('Cloud', { exact: true })).toBeVisible();
    await button(page, 'Home').click();
    await button(page, 'My library').click();
    const draft = page.getByRole('article').filter({ has: page.getByText('Cloud', { exact: true }) });
    const trial = draft.getByRole('button', { name: 'Try a copy', exact: true });
    await trial.press('Enter');
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await expect(trial).toBeFocused();
    const duplicate = draft.getByRole('button', { name: 'Duplicate in library' });
    await duplicate.click();
    await duplicate.click();
    await draft.getByRole('button', { name: /Show actions/ }).click();
    await trial.click();
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await expect(draft.getByRole('button', { name: /Hide actions/ })).toBeVisible();
    await expect(button(page, 'Close')).toBeInViewport({ ratio: .99 });
    await expect(trial).toBeInViewport({ ratio: .99 });
    await expect(trial).toBeFocused();
    await picture(page, 'compact-library-back');
    await button(page, 'Close').click();
    await expect(button(page, 'My library')).toBeVisible();
    await expect(page).not.toHaveURL(/#studio/);
});

test('a saved swimmer starts in water with steering and can restart without changing its island', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const action of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim now', 'Edit world']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    await button(page, 'Close').click();
    await openLibrary(page);
    if (!await button(page, 'Save creation').isVisible()) {
        await button(page, 'Close').click();
        await button(page, world.objects[0].name).click();
        await openLibrary(page);
    }
    await page.getByLabel('Library name', { exact: true }).fill('Midnight fish');
    await button(page, 'Save creation').click();
    const fish = page.getByRole('article').filter({ hasText: 'Midnight fish' });
    await fish.getByRole('button', { name: 'Try a copy', exact: true }).click();
    await button(page, 'Dive').click();
    await button(page, 'Restart').click();
    await expect.poll(async () =>
        page.evaluate(hasDrawingAndWater, {
            bytes: (await page.screenshot()).toString('base64'),
            drawing: 'trout' as const
        })
    ).toBe(true);
    await button(page, 'Rise').click();
    await button(page, 'Back').click();
    expect((await worldFile(page)).world).toEqual(world);
});

test('library Play preserves an unfinished rule and its target picker', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    for (const action of ['More tools', 'Build', 'Games', 'Treasure', 'Done', 'Amber']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('Gem');
    await button(page, 'Save creation').click();
    const gem = page.getByRole('article').filter({ hasText: 'Gem' });
    await expect(gem).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByLabel('Then').selectOption('Open');
    await button(page, 'Which object · Amber').click();
    await page.getByLabel('Find target').fill('Top');
    await page.locator('.targets').getByRole('button', { name: 'Topaz' }).click();
    await openLibrary(page);
    await gem.getByRole('button', { name: 'Try a copy', exact: true }).click();
    await expect(button(page, 'Save rule')).toBeHidden();
    await button(page, 'Back').click();

    const search = page.getByLabel('Find target');
    await expect(search).toHaveValue('Top');
    await expect(search).toBeFocused();
    const confirm = button(page, 'Confirm · Topaz');
    for (const control of [search, confirm]) {
        await expect(control).toBeInViewport({ ratio: .999, timeout: 3000 });
        expect(
            await control.evaluate((element) => {
                const { left, width, top, height, bottom } = element.getBoundingClientRect();
                return width >= 44 && height >= 44 &&
                    [top + 1, top + height / 2, bottom - 1].every((y) =>
                        element.contains(document.elementFromPoint(left + width / 2, y))
                    );
            })
        ).toBe(true);
    }

    const box = await confirm.boundingBox();
    if (!box) {
        throw new Error('The target confirmation is hidden');
    }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (hasTouch) {
        await page.touchscreen.tap(x, y);
    }
    else {
        await page.mouse.click(x, y);
    }
    await button(page, 'Save rule').click();
    await expect(page.getByText('When I touch this creation, open Topaz.')).toBeVisible();
});

test('library Play keeps a Create rule before choosing any target', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('Cloud');
    await button(page, 'Save draft').click();
    const draft = page.getByRole('article').filter({ hasText: 'Cloud' });
    await expect(draft).toBeVisible();
    for (const action of ['Close', 'Moves', 'Abilities', 'Advanced rules · 0', 'Add rule']) {
        await button(page, action).click();
    }
    await page.getByLabel('When').selectOption('Touch begins');
    await openLibrary(page);
    await draft.getByRole('button', { name: 'Try a copy', exact: true }).click();
    await button(page, 'Back').click();
    await expect(page.getByLabel('When')).toHaveValue('Touch begins', { timeout: 3000 });
});

test('Home library separates two saved creatures from the autosave and highlights visiting in Play', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', 'Swim now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'bird', [[5, 'Brush', [27, 30, 32, 30, 32, 35, 39, 35]]]);
    for (const action of ['Make 3D', 'Bring to life', 'Fly now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Ascend')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    const cards = page.getByRole('article');
    await expect(cards.filter({ hasText: 'Draft · 1 object' })).toHaveCount(2);
    await expect(cards.filter({ hasText: 'Autosaved · Archipelago' })).toHaveCount(1);
    await picture(page, 'library-saved-and-autosaved');
    const count = page.getByText('2 saved · 1 autosave', { exact: true });
    await expect(count).toBeInViewport();
    const visit = button(page, 'Visit in Archipelago');
    await expect(visit).toHaveCount(2);
    await expect(visit.first()).toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(page.getByText(/Choose Edit world to place a copy/)).toHaveCount(2);
    const place = button(page, 'Place draft copy').first();
    await expect(place).toBeDisabled();
    await expect(place).not.toHaveCSS('background-color', 'rgb(96, 237, 195)');

    const save = button(page, 'Go to save options');
    const library = page.getByRole('dialog', { name: 'My library' });
    for (const [width, height] of [[844, 390], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'library-landscape-' + width);
        await expect.soft(count).toBeInViewport({ ratio: .98, timeout: 2000 });
        await expect(save).toBeInViewport({ ratio: .98 });
        await expect(cards.first()).toBeInViewport();
        expect(await library.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await save.click();
    await expect(library.getByRole('heading', { name: 'Save a version' })).toBeFocused();
});

test('Home library distinguishes visiting the placed fish from trying a copy', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', 'Swim now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    const visit = button(page, 'Visit in Archipelago');
    await expect(visit).toBeEnabled({ timeout: 3000 });
    await visit.click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Edit world').click();
    const before = await worldFile(page);
    await button(page, 'Close').click();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    await expect(visit).toBeEnabled();
    await button(page, 'Try a copy').click();
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await expect(page.getByRole('dialog', { name: 'My library' })).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Continue').click();
    expect((await worldFile(page)).world).toEqual(before.world);
});
