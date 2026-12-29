import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { createTerrain, type TerrainMaterial } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    drawInQuickWorld,
    picture,
    worldFile
} from './studio-controls.ts';

async function openLake(page: Page, halfLength: number, { halfWidth, centers } = { halfWidth: 8, centers: [60] }) {
    const edits: Record<string, TerrainMaterial> = {};
    for (const center of centers) {
        for (let x = center - halfWidth; x < center + halfWidth; x++) {
            for (let z = -halfLength; z < halfLength; z++) {
                for (let y = -4; y < 0; y++) {
                    edits[[x, y, z].join(',')] = 'Water';
                }
            }
        }
    }
    const terrain = { ...createTerrain('Blank world', 256, 7), edits };
    const lake = { ...createWorld('lake'), name: 'Moon lake', terrain };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'lake.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(lake))
    });
    await expect(button(page, 'Worlds')).toContainText('Moon lake');
    return terrain;
}

async function waterAtSelection(bytes: string) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.drawImage(image, -Math.floor(image.width / 2), -Math.floor(image.height / 2));
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return blue > green && green > red;
}

test('launch a boat in a distant painted lake and undo a second map choice', async ({ page, hasTouch }) => {
    const terrain = await openLake(page, 8);
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Launch as…',
            'Boat',
            'Moon lake · 0 objects'
        ]
    ) {
        await button(page, name).click();
    }
    const map = page.getByLabel('World map', { exact: true });
    await expect(map).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await map.press('ArrowLeft');
    await button(page, 'Preview here').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await expect(button(page, 'Set sail')).toHaveCount(0);
    if (hasTouch) {
        const box = await map.boundingBox();
        if (!box) {
            throw Error('Missing map');
        }
        await map.tap({ position: { x: box.width * 188 / 256, y: box.height / 2 } });
    }
    else {
        await map.press('ArrowRight');
        for (let i = 0; i < 6; i++) {
            await map.press('Shift+ArrowRight');
        }
    }
    await picture(page, 'launch-area');
    const workshop = page.getByRole('dialog', { name: 'Bring to life' });
    await workshop.getByRole('button', { name: 'Zoom in' }).click();
    await picture(page, 'launch-area-zoom');
    const selected = await workshop.locator('.map-surface b').screenshot();
    expect(await page.evaluate(waterAtSelection, selected.toString('base64'))).toBe(true);
    await button(page, 'Preview here').click();
    const preview = page.getByLabel('Boat placement preview');
    await expect(preview).toBeVisible();
    await button(page, 'Position').click();
    const first = await page.getByText(/Moon lake · Water/).innerText();
    await button(page, 'Choose on map').click();
    await map.press('ArrowDown');
    await button(page, 'Preview here').click();
    await expect(preview).toBeVisible();
    await expect(page.getByText(/Moon lake · Water/)).not.toHaveText(first);
    await button(page, 'Undo placement').click();
    await expect(page.getByText(/Moon lake · Water/)).toHaveText(first);
    await picture(page, 'launch-lake-preview');
    await button(page, 'Set sail').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(Math.abs(world.objects[0].x - 60)).toBeLessThan(2);
    expect(Math.abs(world.objects[0].z)).toBeLessThan(2);
    expect(world.terrain).toEqual(terrain);
});

test('turn before the first preview to launch along a narrow channel', async ({ page }) => {
    await openLake(page, 1);
    await page.getByLabel('Drawing canvas').click();
    for (const name of ['Make 3D', 'Bring to life', 'Launch as…', 'Boat', 'Moon lake · 0 objects']) {
        await button(page, name).click();
    }
    const map = page.getByLabel('World map', { exact: true });
    for (let i = 0; i < 6; i++) {
        await map.press('Shift+ArrowRight');
    }
    const workshop = page.getByRole('dialog', { name: 'Bring to life' });
    await workshop.getByRole('button', { name: 'Zoom in' }).click();
    await button(page, 'Preview here').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await expect(button(page, 'Set sail')).toHaveCount(0);
    await button(page, 'Turn creation').click();
    await expect(workshop.getByText(/90°/)).toBeVisible();
    await expect(workshop.getByText(/Water · 60, 0/)).toBeVisible();
    await expect(button(page, 'Whole world')).toBeVisible();
    await button(page, 'Preview here').click();
    await button(page, 'Position').click();
    await expect(page.getByText(/Moon lake · Water · 60, 0 · 90°/)).toBeVisible();
    await expect(button(page, 'Set sail')).toBeEnabled();
});

test('choose a grassy area to fly above as a bird', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Launch as…',
            'Bird',
            'Blank world',
            'Choose on map'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('World map', { exact: true }).press('Shift+ArrowRight');
    const workshop = page.getByRole('dialog', { name: 'Bring to life' });
    await expect(workshop.getByText(/Grass · 10,/)).toBeVisible();
    await expect(workshop.getByText(/fly above the landscape/i)).toBeVisible();
    await button(page, 'Preview here').click();
    await button(page, 'Position').click();
    await expect(page.getByText(/Blank world · Air · 10,/)).toBeVisible();
    await expect(button(page, 'Take flight')).toBeEnabled();
});

test('try a distant building site, back out of a map change and cancel without creating the world', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Launch as…', 'Building', 'Blank world']) {
        await button(page, name).click();
    }
    await button(page, 'Position').click();
    const site = page.getByText(/Blank world · Land/);
    const initial = await site.innerText();
    await button(page, 'Choose on map').click();
    const map = page.getByLabel('World map', { exact: true });
    for (let i = 0; i < 7; i++) {
        await map.press('Shift+ArrowRight');
    }
    const workshop = page.getByRole('dialog', { name: 'Bring to life' });
    const zoom = workshop.getByRole('button', { name: 'Zoom in' });
    await zoom.click();
    for (let i = 0; i < 3; i++) {
        await map.press('Shift+ArrowRight');
    }
    await expect(zoom).toBeVisible();
    const canvas = await map.boundingBox();
    const marker = await workshop.locator('.map-surface b').boundingBox();
    if (!canvas || !marker) {
        throw Error('Missing map or selection marker');
    }
    expect(marker.x + marker.width / 2).toBeGreaterThanOrEqual(canvas.x);
    expect(marker.x + marker.width / 2).toBeLessThan(canvas.x + canvas.width);
    for (let i = 0; i < 3; i++) {
        await map.press('Shift+ArrowRight');
    }
    await expect(workshop.getByRole('status')).toContainText('127.5,');
    for (let i = 0; i < 5; i++) {
        await map.press('Shift+ArrowLeft');
    }
    await button(page, 'Preview here').click();
    await expect(site).toContainText('77.5,');
    const moved = await site.innerText();
    await button(page, 'Choose on map').click();
    await map.press('Shift+ArrowLeft');
    await button(page, 'Back').click();
    await expect(site).toHaveText(moved);
    await expect(button(page, 'Choose on map')).toBeFocused();
    await button(page, 'Undo placement').click();
    await expect(site).toHaveText(initial);
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await expect(button(page, 'Worlds')).toContainText('Fjordfall');
    const { world } = await worldFile(page);
    expect(world.objects).toEqual([]);
    expect(world.sketch.grid.some(Boolean)).toBe(true);
    await expect(button(page, 'Blank world · 0 objects')).toHaveCount(0);
});

async function chooseLake(page: Page) {
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Swim', 'Choose world', 'My worlds']) {
        await button(page, name).click();
    }
}

test('reselect a lake after drawing a path at the automatic spot, undo and release at the distant lake', async ({ page }) => {
    await openLake(page, 8, { halfWidth: 4, centers: [0, 110] });
    await chooseLake(page);
    await page.getByRole('button', { name: /^(This world · )?Moon lake/ }).click();
    await button(page, 'Position').click();
    const position = page.getByLabel('Release position');
    const first = await position.innerText();
    await button(page, 'Set swim path').click();
    await button(page, 'Add right').click();
    await button(page, 'Back').click();
    await button(page, 'My worlds').click();
    await page.getByRole('button', { name: /^Choose area in .*Moon lake/ }).click();
    const map = page.getByLabel('World map', { exact: true });
    for (let i = 0; i < 11; i++) {
        await map.press('Shift+ArrowRight');
    }
    await button(page, 'Preview here').click();
    await button(page, 'Position').click();
    await expect(position).not.toHaveText(first);
    await expect(button(page, 'Undo placement')).toBeEnabled();
    await expect(button(page, 'Release fish')).toBeEnabled();
    await button(page, 'Undo placement').click();
    await expect(position).toHaveText(first);
    await button(page, 'Choose area').click();
    for (let i = 0; i < 11; i++) {
        await map.press('Shift+ArrowRight');
    }
    await button(page, 'Preview here').click();
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    const fish = world.objects[0];
    expect(Math.abs(fish.x - 110)).toBeLessThan(2);
    expect(fish.swim?.route).toEqual([{ x: fish.x + 1, z: fish.z, depth: .12 }]);
});

test('previewing the same lake limits Next spot to the selected area without a redundant undo', async ({ page }) => {
    await openLake(page, 8, { halfWidth: 4, centers: [0, 50] });
    await chooseLake(page);
    await page.getByRole('button', { name: /^(This world · )?Moon lake/ }).click();
    await expect(button(page, 'Next spot')).toBeEnabled();
    const viewport = page.viewportSize()!;
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'lake-position-' + width);
        const spot = page.getByLabel('Release position');
        expect.soft((await spot.boundingBox())!.height).toBeLessThanOrEqual(44);
        await expect.soft(button(page, 'Choose area')).toBeInViewport({ ratio: .98 });
        await expect.soft(button(page, 'Choose spot')).toBeInViewport({ ratio: .98 });
    }
    await page.setViewportSize(viewport);
    await button(page, 'Choose area').click();
    await button(page, 'Preview here').click();
    await expect(button(page, 'Next spot')).toBeDisabled();
    await expect(button(page, 'Undo placement')).toBeDisabled();
});

test('release a swimmer at a distant lake and return to its shore', async ({ page, hasTouch }) => {
    const terrain = await openLake(page, 8, { halfWidth: 8, centers: [110] });
    await chooseLake(page);
    const area = page.getByRole('button', { name: /^Choose area in .*Moon lake/ });
    await expect(area).toBeVisible();
    const automatic = page.getByRole('button', { name: /^(This world · )?Moon lake/ });
    await expect(automatic).toContainText('No clear water');
    await expect(automatic).toBeDisabled();
    await picture(page, 'swim-area-chooser');
    await area.click();
    const map = page.getByLabel('World map', { exact: true });
    await button(page, 'Preview here').click();
    await expect(page.getByRole('alert')).toContainText(/water/i);
    await expect(button(page, 'Release fish')).toHaveCount(0);
    if (hasTouch) {
        const box = await map.boundingBox();
        if (!box) {
            throw Error('Missing map');
        }
        await map.tap({ position: { x: box.width * 233 / 256, y: box.height / 2 } });
    }
    else {
        for (let i = 0; i < 10; i++) {
            await map.press('Shift+ArrowRight');
        }
    }
    await picture(page, 'swim-area');
    await button(page, 'Preview here').click();
    await button(page, 'Position').click();
    const position = page.getByLabel('Release position');
    const first = await position.innerText();
    await button(page, 'Set swim path').click();
    await button(page, 'Add right').click();
    await button(page, 'Next spot').click();
    await expect(position).not.toHaveText(first);
    await button(page, 'Undo placement').click();
    await expect(position).toHaveText(first);
    await button(page, 'Choose area').click();
    await map.press('Shift+ArrowRight');
    await button(page, 'Preview here').click();
    await button(page, 'Position').click();
    await expect(position).not.toHaveText(first);
    await button(page, 'Undo placement').click();
    await expect(position).toHaveText(first);
    await picture(page, 'swim-lake-preview');
    await button(page, 'Release fish').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Map').click();
    await expect(page.getByText(/You · 10[6-9], 9/)).toBeVisible();
    await button(page, 'Back').click();
    await picture(page, 'swim-lake-shore');
    await button(page, 'Follow fish').click();
    await button(page, 'Return to shore').click();
    await button(page, 'Map').click();
    await map.press('Shift+ArrowDown');
    await button(page, 'Guide me').click();
    const guide = page.getByLabel('Waypoint directions');
    await expect(guide).toContainText('10 m');
    await page.keyboard.down('s');
    await expect(guide).toContainText(/[4-8] m/);
    await page.keyboard.up('s');
    await button(page, 'Add another').click();
    await button(page, 'Release fish').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [fish, copy] = world.objects;
    expect(first).toContain(fish.x + ', ' + fish.z);
    expect(fish.swim?.route).toEqual([{ x: fish.x + 1, z: fish.z, depth: .12 }]);
    expect(Math.abs(copy.x - 110)).toBeLessThan(8);
    expect(copy.x).not.toBe(fish.x);
    expect(copy.swim?.route).toEqual([{ x: copy.x + 1, z: copy.z, depth: .12 }]);
    expect(world.terrain).toEqual(terrain);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual([fish]);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual([]);
});

test('choose a distant painted swimming home and keep that lake after turning', async ({ page }) => {
    const terrain = await openLake(page, 8);
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Swim',
            'Moon lake · 0 objects'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Find water')).toBeVisible();
    await button(page, 'Choose on map').click();
    const map = page.getByLabel('World map', { exact: true });
    await expect(map).toBeVisible();
    const box = await map.boundingBox();
    if (!box) {
        throw Error('Missing map');
    }
    await map.click({ position: { x: box.width * 188 / 256, y: box.height / 2 } });
    await button(page, 'Preview here').click();
    await button(page, 'Turn creation').click();
    await button(page, 'Position').click();
    await expect(page.getByText(/Moon lake · Water .*90°/)).toBeVisible();
    await expect(button(page, 'Find water')).toHaveCount(0);
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Swimming with you');
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain).toEqual(terrain);
    expect(world.objects).toHaveLength(1);
    expect(Math.abs(world.objects[0].x - 60)).toBeLessThan(2);
    expect(world.objects[0].swim).toBeUndefined();
});

test('take a swimmer directly into this lake, polish the fish and keep the spot offline', async ({ page, context }) => {
    await openLake(page, 8);
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Swim', 'Place in water', 'Next spot']) {
        await button(page, name).click();
    }
    const position = page.getByLabel('Release position');
    await button(page, 'Position').click();
    const here = (await position.innerText()).split(' · ').at(-2);
    await button(page, 'Back to Shape').click();
    await button(page, 'Shape').click();
    await button(page, 'Polish 3D').click();
    await button(page, 'Use shape').click();
    await button(page, 'Place in water').click();
    await button(page, 'Position').click();
    await expect(position).toContainText(here!);
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    const [fish] = world.objects;
    expect(fish.surface).toBe('Smooth');
    expect(fish.swim?.mode).toBe('Free swim');
    expect(here).toBe(fish.x + ', ' + fish.z);
    await button(page, 'Close').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

async function followRoute(page: Page, ...actions: string[]) {
    for (const action of actions) {
        await button(page, action).click();
    }
}

async function openSwimArea(page: Page, ...route: string[]) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await followRoute(page, 'Ideas', 'Use starter', ...route, 'Place in water', 'Choose area');
    return page.getByRole('combobox', { name: 'Landmark' });
}

async function checkCompactArea(page: Page, name: string, ...controls: Locator[]) {
    const viewport = page.viewportSize()!;
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, name + '-' + width);
        for (
            const control of [...controls, button(page, 'Preview here'), button(page, 'Back'), button(page, 'Cancel')]
        ) {
            await expect.soft(control).toBeInViewport({ ratio: .98, timeout: 1000 });
        }
    }
    await page.setViewportSize(viewport);
}

async function tryRock(page: Page, landmark: Locator) {
    await landmark.selectOption({ label: 'Big rock by the shell' });
    await button(page, 'Preview here').click();
    const warning = page.getByRole('alert');
    await expect(warning).toBeVisible();
    return warning;
}

test('identify the rock and check how far clear water is from the pin before keeping a swimmer', async ({ page, hasTouch }) => {
    const landmark = await openSwimArea(page, 'Make 3D', 'Bring to life', 'Swim', 'Stay nearby');
    await picture(page, 'area');
    await checkCompactArea(page, 'area', landmark);
    const map = page.getByLabel('World map', { exact: true });
    for (let i = 0; i < 5; i++) {
        await map.press('ArrowLeft');
    }
    await map.press('Shift+ArrowUp');
    await map.press('ArrowDown');
    await map.press('ArrowDown');
    await expect(page.getByText('Water · 8.5, 19.5')).toBeVisible();
    await button(page, 'Preview here').click();
    const position = page.getByLabel('Release position');
    await picture(page, 'preview');
    await expect.soft(position).toContainText('9.5 m from pin', { timeout: 1000 });
    await expect.soft(page.getByText(/All three save a copy/)).toBeVisible({ timeout: 1000 });
    for (const [name, effect] of [['Keep here', 'Steer'], ['Release fish', 'Watch'], ['Place in world', 'Edit']]) {
        const action = page.getByRole('dialog').getByRole('button', { name, exact: true });
        await expect.soft(action).toHaveAccessibleDescription(effect, { timeout: 1000 });
        await expect.soft(action.getByText(effect)).toBeInViewport({ ratio: .98, timeout: 1000 });
        const ink = await action.evaluate((button) => getComputedStyle(button).color);
        await expect.soft(action.getByText(effect)).toHaveCSS('color', ink, { timeout: 1000 });
    }
    await button(page, 'Choose area').click();
    await landmark.selectOption({ label: 'Big rock by the shell' });
    await expect(landmark.getByRole('option', { name: 'Big rock by the shell' })).toHaveCount(1, { timeout: 1000 });
    await expect(page.getByText(/· -2\.5, 17\.5/)).toBeVisible();
    await button(page, 'Preview here').click();
    await picture(page, 'blocked');
    const warning = page.getByRole('alert');
    await expect.soft(warning).toContainText(
        /copy.*Back keeps.*successful preview.*new pin.*Cancel.*original.*Place preview/i,
        {
            timeout: 1000
        }
    );
    await checkCompactArea(page, 'blocked', landmark, warning);
    await button(page, 'Back').click();
    await expect(position).toContainText('9.5 m from pin');
    await expect(page.getByText(/Preview · Archipelago · Stay nearby/)).toBeVisible();
    await button(page, 'Choose area').click();
    await tryRock(page, landmark);
    await followRoute(page, 'Cancel', 'Place preview', 'Powers', 'Swim');
    await page.setViewportSize({ width: 1366, height: 768 });
    await button(page, 'View').click();
    await picture(page, 'overview');
    // Shallow water just south of the shell in the desktop overview.
    if (hasTouch) {
        await page.touchscreen.tap(661, 470);
    }
    else {
        await page.mouse.click(661, 470);
    }
    await button(page, 'Try nearby water').click();
    await expect(page.getByText(/m from Big rock by the shell/)).toBeVisible();
    await expect(button(page, 'Place here')).toBeEnabled();
    await picture(page, 'recovery');
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const [fish] = world.objects;
    expect(Math.hypot(fish.x + 2.5, fish.z - 17.5)).toBeLessThanOrEqual(10);
});

test('a blocked swimming copy keeps the driver’s existing controls out of the recovery route', async ({ page }) => {
    const landmark = await openSwimArea(
        page,
        'Make 3D',
        'Bring to life',
        'Drive',
        'Keep for later',
        'Bring to life',
        'Swim'
    );
    const warning = await tryRock(page, landmark);
    await expect(warning).not.toContainText('Place preview', { timeout: 1000 });
});

test('a blocked swimming copy opened from paper returns to paper placement', async ({ page }) => {
    const landmark = await openSwimArea(page, 'More tools', 'Animate', 'Swim');
    const warning = await tryRock(page, landmark);
    await expect(warning).toContainText('Make 3D → Place preview');
    await checkCompactArea(page, 'paper', landmark, warning);
    await button(page, 'Cancel').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Place preview')).toBeVisible();
});
