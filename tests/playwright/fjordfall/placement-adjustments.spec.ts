import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { drawRecipe } from './drawings/draw-recipe.ts';
import {
    button,
    drawInQuickWorld,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

async function previewStarterPlacement(page: Page) {
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot']) {
        await button(page, name).click();
    }
}

test('aiming twice at the same grass from above saves the first point', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await previewStarterPlacement(page);
    await picture(page, 'initial-placement');
    await button(page, 'Focus').click();
    await picture(page, 'focused-placement');
    await page.getByLabel('Placement angle').selectOption('Top');
    for (let step = 0; step < 3; step++) {
        await button(page, 'Zoom out').click();
    }
    const landscape = page.getByLabel('Fjordfall landscape', { exact: true });
    const position = { x: 304, y: 326 };
    await landscape.click({ position });
    await placementPrecision(page);
    const x = Number(await page.getByRole('spinbutton', { name: 'X', exact: true }).inputValue());
    const z = Number(await page.getByRole('spinbutton', { name: 'Z', exact: true }).inputValue());
    expect(Math.abs(x)).toBeGreaterThan(2);
    await button(page, 'Hide tools').click();
    await landscape.click({ position });
    await picture(page, 'repeated-aim');
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ x, z }]);
});

test('Undo walks back rotation, Swim and the water spot, then stops at the original draft', async ({ page }) => {
    await page.goto('/#studio');
    await previewStarterPlacement(page);
    const undo = button(page, 'Undo adjustment');
    await expect(undo).toBeDisabled();
    await button(page, 'Water').click();
    await button(page, 'Swim').click();
    await button(page, 'Rotate').click();
    await undo.click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back').click();
    await undo.click();
    await expect(page.getByText('Make it swim?')).toBeVisible({ timeout: 2500 });
    await undo.click();
    await expect(undo).toBeDisabled();
    await expect(page.getByText('Make it swim?')).toBeHidden();
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Choose spot').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [resident] = (await worldFile(page)).world.objects;
    expect(resident.turns).toBe(0);
    expect(resident.swim).toBeUndefined();
});

async function rotateAfterFailedWaterSearch(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Blank world').click();
    await previewStarterPlacement(page);
    await button(page, 'Water').click();
    await button(page, 'Rotate').click();
}

for (const input of ['coordinates', 'tap']) {
    test('choosing a point by ' + input + ' clears a failed search while Rotate preserves it', async ({ page }) => {
        await rotateAfterFailedWaterSearch(page);
        await expect(button(page, 'Visit Archipelago')).toBeVisible({ timeout: 2000 });
        const confirm = button(page, 'Place here');
        await expect(confirm).toBeDisabled();
        if (input === 'coordinates') {
            await placementPrecision(page);
            await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5');
        }
        else {
            const landscape = page.getByLabel('Fjordfall landscape', { exact: true });
            const box = (await landscape.boundingBox())!;
            await landscape.click({ position: { x: box.width * .7, y: box.height * .5 } });
        }
        await expect(confirm).toBeEnabled({ timeout: 2000 });
        await confirm.click();
        await expect(button(page, 'Saved')).toBeVisible();
        const [resident] = (await worldFile(page)).world.objects;
        expect(resident.turns).toBe(1);
        if (input === 'coordinates') {
            expect(resident.x).toBe(5);
        }
    });
}

test('Undo after rotating a failed Water search keeps placement blocked until a point is chosen', async ({ page }) => {
    await rotateAfterFailedWaterSearch(page);
    const confirm = button(page, 'Place here');
    await expect(confirm).toBeDisabled();
    await button(page, 'Undo adjustment').click();
    await expect(confirm).toBeDisabled({ timeout: 1500 });
    await expect(button(page, 'Visit Archipelago')).toBeVisible();
    await button(page, 'Land').click();
    await expect(confirm).toBeEnabled();
    await button(page, 'Undo adjustment').click();
    await expect(confirm).toBeDisabled();
    await button(page, 'Try nearby land').click();
    await confirm.click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ turns: 0 }]);
});

async function checkCompactPerch(cue: Locator, name: string) {
    const page = cue.page();
    const viewport = page.viewportSize()!;
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, name + '-' + width);
        await expect.soft(cue).toBeInViewport({ ratio: .98, timeout: 1000 });
    }
    await page.setViewportSize(viewport);
}

test('a still creation on or above a treetop suggests flight without choosing it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await previewStarterPlacement(page);
    const hint = page.getByText('Stays here. To fly, choose Powers → Fly.');
    await expect(hint).toHaveCount(0);
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5.5');
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('8.5');
    const height = page.getByLabel('Height (m)', { exact: true });
    await height.fill('2');
    await button(page, 'Hide tools').click();
    await checkCompactPerch(hint, 'still-above-tree');
    await placementPrecision(page);
    await height.fill('0');
    await button(page, 'Hide tools').click();
    await checkCompactPerch(hint, 'still-on-tree');
    await expect(hint).toContainText('Pine northwest of cabin');
    await button(page, 'Powers').click();
    await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await expect(hint).toHaveCount(0);
    await expect(page.getByText(/Treetop .*Place here.*Steer it/)).toBeVisible();
    await button(page, 'Place here').click();
    await expect(button(page, 'Steer it')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ x: 5.5, z: 8.5, abilities: { enabled: ['Fly'] } }]);
});

async function tapPine(page: Page, hasTouch: boolean) {
    // Top face of the pine ahead of the starting point in the 390 × 844 view.
    if (hasTouch) {
        await page.touchscreen.tap(290, 334);
    }
    else {
        await page.mouse.click(290, 334);
    }
}

test('a tree tap after Air keeps the height visible through Fly until the player lowers it', async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await previewStarterPlacement(page);
    await button(page, 'Air').click();
    await tapPine(page, hasTouch);
    await picture(page, 'above-pine');
    const hover = page.getByText(/4\sm above treetop/);
    const route = 'More tools → Advanced → Height 0 m';
    await expect.soft(hover).toContainText(route, { timeout: 2000 });
    await expect.soft(hover).toBeInViewport({ ratio: .98, timeout: 2000 });
    await button(page, 'Powers').click();
    await expect(button(page, 'Stay')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await picture(page, 'fly-above-pine');
    await expect.soft(hover).toContainText(route, { timeout: 2000 });
    await checkCompactPerch(hover, 'fly-above-pine');
    await page.setViewportSize({ width: 1366, height: 768 });
    await picture(page, 'fly-above-pine-wide');
    await expect(hover).toBeInViewport({ ratio: .98 });
    await page.setViewportSize({ width: 390, height: 844 });
    await placementPrecision(page);
    const height = page.getByLabel('Height (m)', { exact: true });
    await expect(height).toHaveValue('4');
    await expect.soft(hover).toContainText('Advanced → Height 0 m', { timeout: 2000 });
    await expect.soft(hover).not.toContainText('More tools');
    await height.fill('0');
    await button(page, 'Hide tools').click();
    await expect(hover).toHaveCount(0);
    await expect(page.getByText(/Treetop .*Place here.*Steer it/)).toBeVisible();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [{ height: savedHeight = 0, abilities }] = (await worldFile(page)).world.objects;
    expect(savedHeight).toBe(0);
    expect(abilities?.enabled).toContain('Fly');
});

test('lower a hovering flyer onto a treetop before Move here', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Fly',
            'Save design',
            'Choose spot',
            'Air',
            'Place here',
            'Move again',
            'Free'
        ]
    ) {
        await button(page, name).click();
    }
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5.3');
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('10.8');
    const height = page.getByLabel('Height (m)', { exact: true });
    await height.fill('2.6');
    await picture(page, 'hover');
    const hint = page.getByText(/2\.6\sm above treetop/);
    await expect.soft(hint).toContainText(/Advanced → Height 0\u00a0m/, { timeout: 900 });
    await checkCompactPerch(hint, 'hover');
    await button(page, 'Hide tools').click();
    await picture(page, 'hover-closed');
    await expect.soft(hint).toContainText('More tools → Advanced → Height 0 m', { timeout: 900 });
    await checkCompactPerch(hint, 'hover-closed');
    await placementPrecision(page);
    await expect(height).toHaveValue('2.6');
    await height.fill('0');
    await picture(page, 'on-tree');
    await expect.soft(page.getByText(/On treetop/)).toBeInViewport({ ratio: .98, timeout: 900 });
    await button(page, 'Move here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ x: 5.3, z: 10.8, abilities: { enabled: ['Fly'] } }]);
    expect(world.objects[0].height ?? 0).toBe(0);
});

test('choose a treetop home instead of launching a copy in clear air', async ({ page, context, hasTouch, browserName }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Draw mine').click();
    await drawRecipe(page, 'bird', [
        [5, 'Pencil', [15, 18, 31, 29, 42, 24, 38, 32, 45, 34, 31, 37, 15, 18], [32, 32]],
        [2, 'Brush', [39, 32, 44, 32]]
    ]);
    for (const action of ['Make 3D', 'Play in world', 'Fly']) {
        await button(page, action).click();
    }
    await expect(page.getByText(/To perch, Save design → Choose spot → Free/)).toBeInViewport({
        ratio: .98,
        timeout: 1500
    });
    await button(page, 'Copy here').click();
    const perch = page.getByText(/Back to Fly preview → Save design → Choose spot → Free/);
    await picture(page, 'launch');
    await checkCompactPerch(perch, 'launch');
    await expect(page.getByText(/Fly a copy from clear air/)).toContainText('Your original stays in Archipelago');
    await expect.soft(perch).toBeInViewport({ ratio: .98, timeout: 1000 });
    await button(page, 'Choose on map').click();
    await picture(page, 'map');
    await expect.soft(perch).toBeInViewport({ ratio: .98, timeout: 1000 });
    await button(page, 'Back').click();
    for (const action of ['Back', 'Save design', 'Choose spot', 'Free']) {
        await button(page, action).click();
    }
    await picture(page, 'perch');
    await tapPine(page, hasTouch);
    await picture(page, 'tapped');
    await expect.soft(page.getByText(/Treetop .*Place here.*Steer it/)).toBeInViewport({ ratio: .98, timeout: 1000 });
    await button(page, 'Place here').click();
    await button(page, 'Draw another').waitFor();
    await picture(page, 'saved');
    await button(page, 'Steer it').click();
    const ascend = button(page, 'Ascend');
    await ascend.waitFor();
    const lift = page.getByRole('status').getByText(
        hasTouch ? 'Hold Up to lift off, then push the stick forward' : 'Hold R to lift off, then W to fly forward'
    );
    const sizes = hasTouch ? [[320, 568], [390, 844], [568, 320], [844, 390]] : [[1366, 768]];
    for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await picture(page, 'lift-' + width);
        await expect.soft(lift).toBeInViewport({ ratio: .98, timeout: 2000 });
        const invite = await page.getByRole('button', { name: /^Invite / }).boundingBox();
        const hint = await lift.boundingBox();
        expect.soft(invite!.y + invite!.height).toBeLessThanOrEqual(hint!.y);
    }
    const touch = hasTouch && browserName === 'chromium' ? await context.newCDPSession(page) : undefined;
    if (touch) {
        const box = (await ascend.boundingBox())!;
        const point = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    }
    else {
        await page.keyboard.down('r');
    }
    await expect(page.getByText(/Away from home/)).toBeVisible();
    if (touch) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.keyboard.up('r');
    }
    await expect(lift).toBeHidden();
    await picture(page, 'away');
    await button(page, 'Return home').click();
    await button(page, 'Edit world').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Fly'] } }]);
    const [bird] = world.objects;
    expect([Math.floor(bird.x), Math.floor(bird.z)]).toEqual([5, 8]);
    expect(bird.height ?? 0).toBe(0);
    expect(world.terrain?.edits['5,6,8']).toBe('Leaves');
});

test('an existing flyer keeps its new ride and wings when choosing a perch from the world map', async ({ page, context, hasTouch }) => {
    async function press(label: string) {
        const control = button(page, label);
        if (hasTouch) {
            await control.tap();
        }
        else {
            await control.click();
        }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await press('Choose world');
    await drawInQuickWorld(page, 'Archipelago');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Fly',
            'Save design',
            'Play in world',
            'Fly'
        ]
    ) {
        await press(name);
    }
    await page.getByLabel('Ride feel').selectOption('Graceful');
    for (const name of ['Berry', 'Copy here', 'Choose on map']) {
        await press(name);
    }
    await picture(page, 'perch-map');
    const route = page.getByText(/Back to Fly preview → Save design → Choose spot → Free/);
    await expect.soft(route).toBeInViewport({ ratio: .98, timeout: 1200 });
    await press('Back');
    await expect.soft(route).toBeInViewport({ ratio: .98, timeout: 1200 });
    await press('Back');
    await expect(page.getByLabel('Ride feel')).toHaveValue('Graceful');
    for (const name of ['Save design', 'Choose spot', 'Free', 'Place here']) {
        await press(name);
    }
    await expect(button(page, 'Steer it')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{
        rideFeel: 'Graceful',
        abilities: { enabled: ['Fly'] },
        travelDesign: { wings: { tint: 0xff3399 } }
    }]);
});

for (const movement of ['Drive', 'Stay', 'Fly']) {
    test('Bird launch only suggests a perch without replacing ' + movement, async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await drawInQuickWorld(page, 'Archipelago');
        const draft = movement === 'Stay' ? [] : ['Play in world', movement, 'Save design'];
        const launch = ['Play in world', 'Launch as…', 'Bird', 'Archipelago · 0 objects'];
        for (const name of ['Ideas', 'Use starter', 'Make 3D', ...draft, ...launch]) {
            await button(page, name).click();
        }
        const cue = page.getByText(/Perch\?/);
        await expect(button(page, 'Take flight')).toBeVisible();
        if (movement === 'Drive') {
            await expect.soft(cue).toHaveCount(0, { timeout: 1000 });
        }
        else {
            const route = movement === 'Fly' ? 'Free' : 'Powers → Fly → Free';
            await expect(cue).toContainText('Cancel → Choose spot → ' + route);
        }
        await button(page, 'Cancel').click();
        await button(page, 'Choose spot').click();
        if (movement !== 'Fly') {
            await button(page, 'Powers').click();
            await button(page, 'Fly').click();
        }
        if (movement === 'Drive') {
            await expect(button(page, 'Switch to Fly')).toBeVisible();
            await expect(button(page, 'Free')).toBeHidden();
        }
        else {
            await expect(button(page, 'Free')).toBeVisible();
        }
    });
}

for (const start of ['Fly', 'Launch as…']) {
    test('perching in 3D via ' + start + ' returns to placement', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/');
        await button(page, 'Choose world').click();
        await drawInQuickWorld(page, 'Archipelago');
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', start]) {
            await button(page, action).click();
        }
        const fly = start === 'Fly';
        if (fly) {
            await page.getByLabel('Ride feel').selectOption('Graceful');
            await button(page, 'Berry').click();
            await button(page, 'Copy here').click();
        }
        else {
            await button(page, 'Bird').click();
            await button(page, 'Archipelago · 0 objects').click();
        }
        const cue = page.getByText(/Perch\?/);
        const route = fly
            ? 'Back to Fly preview → Save design → Choose spot → Free'
            : 'Cancel → Choose spot → Powers → Fly → Free';
        await expect.soft(cue).toContainText(route, { timeout: 1000 });
        await checkCompactPerch(cue, 'paper');
        await button(page, 'Choose on map').click();
        await expect.soft(cue).toContainText(route, { timeout: 1000 });
        await expect.soft(cue).toBeInViewport({ ratio: .98, timeout: 1000 });
        await button(page, 'Back').click();
        const close = fly ? ['Back', 'Save design'] : ['Cancel'];
        const powers = fly ? [] : ['Powers', 'Fly'];
        for (const action of [...close, 'Choose spot', ...powers, 'Free', 'Place here']) {
            await button(page, action).click();
        }
        await expect(button(page, 'Saved')).toBeVisible();
        const { world } = await worldFile(page);
        expect(world.objects).toMatchObject([{
            abilities: { enabled: ['Fly'] },
            ...(fly && { rideFeel: 'Graceful', travelDesign: { wings: { tint: 0xff3399 } } })
        }]);
    });
}

test('walking beneath the cabin pines shows the same name as the placement preview', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.keyboard.down('d');
    await expect(page.getByText('Pine northwest of cabin', { exact: true })).toBeVisible();
    await page.keyboard.up('d');
    await picture(page, 'pine-on-foot');
});
