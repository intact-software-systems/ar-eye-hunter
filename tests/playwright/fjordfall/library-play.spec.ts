import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { isVersion } from '../../../apps/fjordfall/src/library/library-version.ts';
import { drawRecipe } from './drawings/draw-recipe.ts';
import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, picture, placementPrecision, worldFile } from './studio-controls.ts';

async function openLibrary(page: Page) {
    await button(page, 'Worlds').click();
    if (!await page.getByLabel('Import library file').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
}

async function openLibraryWithPlacedStarter(page: Page) {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here', 'Build tools']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
}

async function readVersion(page: Page, card: Locator) {
    const tools = card.getByRole('button', { name: 'Copies, gifts & files' });
    if (await tools.getAttribute('aria-expanded') === 'false') {
        await tools.click();
    }
    const download = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Export library file' }).click();
    return readFile(await (await download).path(), 'utf8');
}

async function openArrivalMap(page: Page) {
    await button(page, 'Map').click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    const position = /You · (-?\d+, -?\d+) ·/.exec(await map.innerText());
    if (!position) {
        throw Error('The exploration map did not show the player position.');
    }
    return { map, position: position[1] };
}

async function readLandArrival(page: Page) {
    const { position } = await openArrivalMap(page);
    await button(page, 'Back').click();
    await button(page, 'Edit world').click();
    return position;
}

async function expectResidentArrival(page: Page, name: string, selectedIndex: number) {
    const arrival = await readLandArrival(page);
    const positions = [];
    for (const index of [0, 1]) {
        await button(page, name).nth(index).click();
        await button(page, 'Visit creation').click();
        positions.push(await readLandArrival(page));
    }
    expect(positions[0]).not.toBe(positions[1]);
    expect(arrival).toBe(positions[selectedIndex]);
}

async function readVioletFlank(page: Page) {
    const bytes = await page.screenshot();
    return page.evaluate(async (png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, image.height * .4, image.width, image.height * .2).data;
        let violet = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            const red = pixels[i];
            const green = pixels[i + 1];
            const blue = pixels[i + 2];
            if (blue > green + 30 && red > green + 25 && Math.abs(red - blue) < 40) {
                violet++;
            }
        }
        return violet;
    }, bytes.toString('base64'));
}

test('drive a saved creation and return to a different draft without changing either', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Place',
            'Build tools',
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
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
    await button(page, 'Back to drawing').click();
    await expect(page.getByLabel('Object name')).toHaveValue('Creation 1');
    await openLibrary(page);
    await button(page, 'New world').click();
    await openLibrary(page);
    await edit.click();
    const name = page.getByLabel('Object name');
    await expect(name).toHaveValue('Creation 1');
    await name.fill('Sunset');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await card.getByRole('button', { name: 'Copies, gifts & files' }).click();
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
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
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
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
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
    await draft.getByRole('button', { name: 'Copies, gifts & files' }).click();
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
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now', 'Edit world']) {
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await page.getByLabel('Library name', { exact: true }).fill('Cloud');
    await button(page, 'Save draft').click();
    const draft = page.getByRole('article').filter({ hasText: 'Cloud' });
    await expect(draft).toBeVisible();
    for (const action of ['Close', 'Powers', 'Abilities', 'Advanced rules · 0', 'Add rule']) {
        await button(page, action).click();
    }
    await page.getByLabel('When').selectOption('Touch begins');
    await openLibrary(page);
    await draft.getByRole('button', { name: 'Try a copy', exact: true }).click();
    await button(page, 'Back').click();
    await expect(page.getByLabel('When')).toHaveValue('Touch begins', { timeout: 3000 });
});

test('Home library separates a nearby visit from watching a stationary creation', async ({ page }) => {
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Place',
            'Home screen',
            'My library'
        ]
    ) {
        await button(page, action).click();
    }
    const card = page.getByRole('article').filter({ hasText: 'Draft · 1 object' });
    await expect(card).toBeVisible();
    await picture(page, 'library-stationary');
    const resident = card.getByRole('group', { name: 'Creation 1 in Fjordfall' });
    await expect(card).toContainText('Private original', { timeout: 2000 });
    const visit = resident.getByRole('button', { name: 'Visit nearby' });
    await expect(visit).toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(resident.getByRole('button', { name: 'Watch' })).not.toHaveCSS(
        'background-color',
        'rgb(96, 237, 195)'
    );
    await visit.press('Enter');
    await expect(button(page, 'Actions for Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    await openLibrary(page);
    await resident.getByRole('button', { name: 'Watch' }).click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'Actions for Creation 1')).toBeHidden();
});

for (const launch of ['Fly now', 'Make a friend']) {
    test('a single library shortcut reaches the resident after ' + launch, async ({ page }) => {
        await page.goto('/');
        for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', launch]) {
            await button(page, action).click();
        }
        if (launch === 'Make a friend') {
            await button(page, 'Here · Fjordfall').click();
        }
        const control = button(page, launch === 'Fly now' ? 'Ascend' : 'My companion');
        await expect(control).toBeVisible();
        await button(page, 'Edit world').click();
        await openLibrary(page);
        const card = page.getByRole('article').filter({ hasText: 'Draft · 1 object' });
        const shortcut = card.getByRole('button', { name: launch === 'Fly now' ? 'Steer it' : 'Visit nearby' });
        await expect(shortcut).toBeEnabled();
        await expect(card.getByRole('button', { name: /^(Watch|Play|Visit) in / })).toHaveCount(0);
        await shortcut.click();
        await expect(control).toBeVisible();
    });
}

test('Home library separates two saved creatures from the autosave and highlights visiting in Play', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'bird', [[5, 'Brush', [27, 30, 32, 30, 32, 35, 39, 35]]]);
    for (const action of ['Make 3D', 'Play in world', 'Fly now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Ascend')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    const cards = page.getByRole('article');
    await expect(cards.filter({ hasText: 'Draft · 1 object' })).toHaveCount(2);
    await expect(cards.filter({ hasText: 'Autosaved · Fjordfall' })).toHaveCount(1);
    await picture(page, 'library-saved-and-autosaved');
    const count = page.getByText('2 saved · 1 autosave', { exact: true });
    await expect(count).toBeInViewport();
    const watch = button(page, 'Watch in Fjordfall');
    const steer = button(page, 'Steer it');
    await expect(watch).toHaveCount(1);
    await expect(watch).toHaveCSS('background-color', 'rgb(96, 237, 195)');
    await expect(steer).toHaveCSS('background-color', 'rgb(96, 237, 195)');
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
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    const watch = button(page, 'Watch in Fjordfall');
    await expect(watch).toBeEnabled({ timeout: 3000 });
    await watch.click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Edit world').click();
    const before = await worldFile(page);
    await button(page, 'Close').click();
    await button(page, 'Home screen').click();
    await button(page, 'My library').click();
    await expect(watch).toBeEnabled();
    await button(page, 'Try a copy').click();
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await expect(page.getByRole('dialog', { name: 'My library' })).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Continue').click();
    expect((await worldFile(page)).world).toEqual(before.world);
    await button(page, 'Close').click();
    await openLibrary(page);
    await button(page, 'Swim as it').click();
    await expect(button(page, 'Dive')).toBeVisible();
});

test('edit a resident from Home without placing a third fish or losing unfinished work', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const name = page.getByLabel('Object name');
    for (const fish of ['Guppy', 'Minnow']) {
        if (fish === 'Minnow') {
            await button(page, 'Draw').click();
        }
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        if (fish === 'Minnow') {
            await button(page, 'Colour #ab74ce').click();
            await button(page, 'Fill').click();
            await page.getByLabel('Drawing canvas').click();
        }
        await button(page, 'Make 3D').click();
        await name.fill(fish);
        await name.press('Enter');
        await button(page, 'Play in world').click();
        await button(page, 'Swim now').click();
        await expect(button(page, 'Dive')).toBeVisible();
    }
    await button(page, 'Edit world').click();
    const [guppy, minnow] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await button(page, 'Make 3D').click();
    await name.fill('Work in progress');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Home screen').click();
    await page.reload();
    await button(page, 'My library').click();
    const card = page.getByRole('article').filter({ has: page.getByText('Guppy', { exact: true }) });
    await expect(card.getByRole('button', { name: 'Edit a copy' })).toBeEnabled();
    await card.getByRole('button', { name: 'Edit in Fjordfall' }).click({ timeout: 3000 });
    await expect(name).toHaveValue('Guppy');
    await name.fill('Sunrise');
    await name.press('Enter');
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toEqual([{ ...guppy, name: 'Sunrise' }, minnow]);
    await button(page, 'Close').click();
    await button(page, 'Create').click();
    await expect(name).toHaveValue('Work in progress');
});

test('a blocked copy reopens the unfinished edit from Draw and Build in one tap', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const action of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place', 'Build tools', 'Edit creation']
    ) {
        await button(page, action).click();
    }
    await button(page, 'Draw').click();
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    const card = page.getByRole('article').filter({ hasText: 'Draft · 1 object' });
    await card.getByRole('button', { name: 'Place draft copy' }).click();
    const refusal = card.getByRole('alert');
    await expect(refusal).toContainText('Finish editing');
    await refusal.getByRole('button', { name: 'Back to drawing' }).click();
    await expect(button(page, 'Apply changes')).toBeVisible({ timeout: 2500 });
    await button(page, 'Build').click();
    await openLibrary(page);
    await card.getByRole('button', { name: 'Edit a copy' }).click();
    await expect(refusal).toContainText('Finish your current drawing');
    await refusal.getByRole('button', { name: 'Back to drawing' }).click({ timeout: 2000 });
    await expect(button(page, 'Apply changes')).toBeVisible();
});

test('a resident in another world has a route to visit alongside placing a copy', async ({ page }) => {
    await openLibraryWithPlacedStarter(page);
    await button(page, 'New world').click();
    await openLibrary(page);
    const card = page.getByRole('article').filter({ hasText: /Lives in .*Fjordfall/ });
    await expect(card.getByRole('button', { name: 'Place draft copy' })).toBeEnabled();
    await expect(card).toContainText(/open .*worlds.*visit/i, { timeout: 2000 });
});

test('a past version does not claim the latest drawing’s gallery number', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await button(page, 'Save draft').click();
    await button(page, 'Save next version').click();
    await button(page, 'Save creation').click();
    const card = page.getByRole('article').filter({ hasText: '2 versions' });
    await expect(card.getByText(/Gallery \d/)).toBeVisible();
    await card.getByLabel('Past version').selectOption({ index: 1 });
    await expect(card.getByText(/Gallery \d/)).toHaveCount(0, { timeout: 1500 });
});

test('placing from Draw preserves a pending Build placement', async ({ page }) => {
    await openLibraryWithPlacedStarter(page);
    await button(page, 'Place draft copy').click();
    await button(page, 'Try nearby land').click();
    await button(page, 'More tools').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    await openLibrary(page);
    await expect(button(page, 'Watch in Fjordfall')).toBeVisible();
    await expect(button(page, 'Edit in Fjordfall')).toHaveCount(0, { timeout: 2000 });
    await button(page, 'Place draft copy').click();
    await button(page, 'Place draft copy').click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(page.getByRole('article').getByRole('alert')).toContainText(/cancel.*Build/, { timeout: 2000 });
    await button(page, 'Back to placement').click({ timeout: 2000 });
    await expect(button(page, 'Place')).toBeEnabled();
});

test('choose the higher resident when two copies share a spot', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'Place here']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const [ground] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await openLibrary(page);
    await button(page, 'Place draft copy').click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill(String(ground.x));
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill(String(ground.z));
    await page.getByRole('spinbutton', { name: 'Height (m)' }).fill('4');
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [, high] = (await worldFile(page)).world.objects;
    expect(high).toMatchObject({ x: ground.x, z: ground.z, height: 4, name: ground.name });
    await button(page, 'Close').click();
    await openLibrary(page);
    const choose = button(page, 'Choose resident in Fjordfall');
    const emphasis = await choose.evaluate((node) => getComputedStyle(node).backgroundColor);
    await choose.click();
    await picture(page, 'stacked-residents');
    await expect.soft(button(page, 'Hide residents in Fjordfall')).not.toHaveCSS('background-color', emphasis, {
        timeout: 1500
    });
    const lower = page.getByRole('group', { name: /Creation 1 #1 in Fjordfall/ });
    await expect(lower).toHaveAccessibleName(/Height 0 m/, { timeout: 2000 });
    const upper = page.getByRole('group', { name: /Creation 1 #2 in Fjordfall .*Height 4 m/ });
    await upper.getByRole('button', { name: 'Edit in Fjordfall' }).click();
    const name = page.getByLabel('Object name');
    await name.fill('Sky trout');
    await name.press('Enter');
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual([ground, { ...high, name: 'Sky trout' }]);
});

test('choose between residents of one drawing and return to a pending placement', async ({ page }) => {
    await openLibraryWithPlacedStarter(page);
    await button(page, 'Place draft copy').click();
    await openLibrary(page);
    await expect(page.getByText('Finish placing your creation first.')).toBeVisible();
    await button(page, 'Back to placement').click();
    await button(page, 'Try nearby land').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await openLibrary(page);
    await button(page, 'Choose resident in Fjordfall').click();
    const residents = page.getByRole('group', { name: /Creation 1 #[12] in Fjordfall/ });
    await expect(residents).toHaveCount(2);
    await expect(residents.first()).toBeInViewport();
    await picture(page, 'choose-resident');
    await residents.last().getByRole('button', { name: 'Watch in Fjordfall' }).click();
    await expectResidentArrival(page, 'Creation 1', 1);
    const [original, copy] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await openLibrary(page);
    const card = page.getByRole('article').filter({ hasText: 'Draft · 1 object' });
    const source = await readVersion(page, card);
    await page.context().setOffline(true);
    await page.reload();
    await openLibrary(page);
    await button(page, 'Choose resident in Fjordfall').press('Enter');
    await residents.last().getByRole('button', { name: 'Edit in Fjordfall' }).click();
    const name = page.getByLabel('Object name');
    await name.fill('Second trout');
    await name.press('Enter');
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual([original, { ...copy, name: 'Second trout' }]);
    await button(page, 'Close').click();
    await openLibrary(page);
    expect(await readVersion(page, card)).toBe(source);
    await button(page, 'Choose resident in Fjordfall').click();
    await expect(page.getByRole('group', { name: /Creation 1 in Fjordfall/ })).toBeVisible();
    await expect(page.getByRole('group', { name: /Second trout in Fjordfall/ })).toBeVisible();
});

test('return to a drawing from Home when an edit would replace it', async ({ page }) => {
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version'
        ]
    ) {
        await button(page, action).click();
    }
    await button(page, 'Edit a copy').click();
    await expect(page.getByRole('alert')).toContainText('Finish your current drawing');
    await picture(page, 'return-to-drawing');
    await button(page, 'Back to drawing').click();
    await expect(page.getByLabel('Object name')).toHaveValue('Creation 1');
});

test('distinguish two Ripple drawings, try one and visit the other', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (const index of [1, 2]) {
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        if (index === 2) {
            await button(page, 'Colour #ab74ce').click();
            await button(page, 'Fill').click();
            await page.getByLabel('Drawing canvas').click();
        }
        await button(page, 'Make 3D').click();
        const name = page.getByLabel('Object name');
        await name.fill('Ripple');
        await name.press('Enter');
        await button(page, 'Play in world').click();
        await button(page, 'Swim now').click();
        await expect(button(page, 'Dive')).toBeVisible();
        if (index === 1) {
            await button(page, 'Draw').click();
        }
    }
    await button(page, 'Home screen').click();
    await page.reload();
    await button(page, 'My library').click();
    const cards = page.getByRole('article').filter({ has: page.getByText('Ripple', { exact: true }) });
    await expect(cards).toHaveCount(2);
    await expect(button(page, 'Go to save options')).toBeEnabled();
    await picture(page, 'two-ripples');
    for (const index of [0, 1]) {
        const card = cards.nth(index);
        const portrait = card.getByRole('img', { name: 'Ripple' });
        await portrait.scrollIntoViewIfNeeded();
        await expect(portrait).toBeInViewport({ ratio: .98 });
        await expect(card.getByText('Lives in Fjordfall')).toBeVisible();
        await expect(card.getByText('Gallery ' + (index + 1))).toBeVisible();
    }
    await button(page, 'Living gallery').click();
    const exhibit = page.getByLabel('Choose exhibit');
    await exhibit.selectOption({ index: 1 });
    await expect(exhibit.locator('option:checked')).toHaveText('2 of 2 · Ripple');
    await button(page, 'Back to library').click();
    const first = await readVersion(page, cards.first());
    const second = await readVersion(page, cards.last());
    // Library order depends on generated IDs, while the world retains placement order.
    const sketches = [first, second].map((file) => {
        const version = JSON.parse(file);
        if (!isVersion(version)) {
            throw Error('Invalid Ripple export');
        }
        return version.world.objects[0].sketch;
    });
    const violet = sketches.findIndex(({ grid, palette }) =>
        grid.some((ink) => palette[ink - 1]?.colour === '#ab74ce')
    );
    expect(violet).toBeGreaterThanOrEqual(0);
    const plain = 1 - violet;
    expect(sketches[plain].grid).not.toEqual(sketches[violet].grid);
    const trial = cards.nth(violet).getByRole('button', { name: 'Try a copy' });
    await trial.click();
    await expect(button(page, 'Restart')).toBeVisible();
    await expect.poll(() => readVioletFlank(page)).toBeGreaterThan(500);
    await picture(page, 'trial-ripple');
    await button(page, 'Back').click();
    await expect(trial).toBeFocused();
    expect(await readVersion(page, cards.first())).toEqual(first);
    expect(await readVersion(page, cards.last())).toEqual(second);
    await cards.nth(plain).getByRole('button', { name: 'Watch in Fjordfall' }).click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Follow fish').click();
    await expect(button(page, 'Feed fish')).toBeVisible();
    // Two fish can share a bank viewpoint and move between visits. Compare both in one map snapshot.
    const { map, position } = await openArrivalMap(page);
    const landmark = map.getByRole('combobox', { name: 'Landmark' });
    await landmark.selectOption({ label: 'Ripple' });
    await expect(map.getByText('Ripple · ' + position, { exact: true })).toBeVisible();
    await landmark.selectOption({ label: 'Ripple · 2' });
    const twin = map.getByText(/^Ripple · 2 · -?\d+, -?\d+$/);
    expect(await twin.innerText()).not.toBe('Ripple · 2 · ' + position);
    await button(page, 'Back').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.map((item) => item.sketch.grid)).toEqual([sketches[plain].grid, sketches[violet].grid]);
});
