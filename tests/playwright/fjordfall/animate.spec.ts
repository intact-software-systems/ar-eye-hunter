import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test('animate a whole fish without selecting blocks, undo and place it', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(page.getByLabel('Animate target')).toHaveValue('');
    await button(page, 'Bounce').click();
    await button(page, 'Preview clip').click();
    await button(page, 'Stop preview').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Redo').click();
    await expect(button(page, 'Preview clip')).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{ whole: true, ability: 'Automatic', clip: { name: 'Bounce' } }]);
});

test('pick a pivot on the fish and start when approached', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await button(page, 'Swing').click();
    await page.getByLabel('Start animation').selectOption('Approach');
    await button(page, 'Pick pivot').click();
    const surface = page.getByLabel('Motion surface');
    await surface.click({ position: { x: 5, y: 5 } });
    await expect(button(page, 'Use pivot')).toBeDisabled();
    await surface.click();
    await expect(page.getByLabel('Pivot marker')).toBeVisible();
    await button(page, 'Use pivot').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{ whole: true, ability: 'Approach' }]);
});

test('discard then keep a drag as a single undoable animation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    for (const action of ['Discard recording', 'Keep recording']) {
        await button(page, 'Camera').click();
        await button(page, 'Side').click();
        await button(page, 'Done').click();
        await button(page, 'Record movement').click();
        await button(page, 'Front').click({ timeout: 1500 });
        await expect(page.getByLabel('Motion surface')).toBeVisible();
        const box = (await page.getByLabel('Motion surface').boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 55, y - 30, { steps: 6 });
        await page.mouse.up();
        await button(page, 'Replay recording').click();
        await button(page, action).click();
        await expect(button(page, 'Preview clip')).toHaveCount(action === 'Keep recording' ? 1 : 0);
    }
    await button(page, 'Undo').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const clip = world.objects[0].parts?.[0].clip;
    expect(clip?.name).toBe('Recorded');
    expect(clip?.keys.at(-1)?.translation[0]).toBeGreaterThan(0);
});

test('draw and correct a route on the landscape before enabling Move', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(page.getByText('Place your creation to draw a path.')).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await button(page, 'Animate').click();
    await button(page, 'Draw path').click();
    const surface = page.getByLabel('Motion surface');
    const box = (await surface.boundingBox())!;
    const x = box.width / 2;
    const y = box.height * .56;
    await surface.click({ position: { x: x - 40, y } });
    await button(page, 'Cancel path').click();
    await button(page, 'Draw path').click();
    await expect(button(page, 'Save path')).toBeDisabled();
    await surface.click({ position: { x: x + 40, y } });
    await surface.click({ position: { x: x + 60, y } });
    await expect(page.getByLabel('Route point 2')).toBeVisible();
    await button(page, 'Undo point').click();
    await expect(page.getByLabel('Route point 2')).toHaveCount(0);
    await button(page, 'Save path').click();
    await expect(page.getByRole('status').filter({ hasText: 'Path saved' })).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.enabled).toContain('Move');
    expect(world.objects[0].abilities?.route).toHaveLength(1);
});

test('leaving the workshop drops the recording surface without affecting the draft', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await button(page, 'Record movement').click();
    await expect(page.getByLabel('Motion surface')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Motion surface')).toHaveCount(0);
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(button(page, 'Record movement')).toBeVisible();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
});

test('preview Bob, Swing and Spin privately, then keep a single editable motion', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life']) {
        await button(page, name).click();
    }
    const picker = page.getByRole('dialog', { name: 'Bring to life' });
    await expect(picker.getByRole('button', { name: 'Bob', exact: true })).toBeVisible({ timeout: 2000 });
    for (const name of ['Swing', 'Spin', 'Bob']) {
        await picker.getByRole('button', { name, exact: true }).click();
        await expect(picker.getByLabel(name + ' preview')).toBeVisible();
        await expect(button(page, 'Keep ' + name)).toBeInViewport();
    }
    const speed = picker.getByRole('slider', { name: 'Motion speed' });
    await speed.focus();
    await speed.press('ArrowRight');
    await button(page, 'Pause preview').click();
    await expect(picker.getByText(/creation rises.*Springboard/i)).toBeVisible();
    const bob = picker.getByLabel('Bob preview');
    const hero = (await bob.boundingBox())!;
    const resume = (await button(page, 'Resume preview').boundingBox())!;
    expect(resume.x >= hero.x + hero.width || resume.y >= hero.y + hero.height).toBe(true);
    if (page.viewportSize()!.width > 780) {
        expect((await speed.boundingBox())!.x).toBeGreaterThanOrEqual(hero.x + hero.width);
    }
    await picture(page, 'quick-motion');
    const still = await bob.screenshot();
    expect(await bob.screenshot()).toEqual(still);
    await button(page, 'Resume preview').click();
    await expect.poll(async () => !(await bob.screenshot()).equals(still)).toBe(true);
    await button(page, 'Pause preview').click();
    const pausedPose = await bob.screenshot();
    await speed.press('ArrowRight');
    expect((await bob.screenshot()).equals(pausedPose), 'changing speed should preserve the paused pose').toBe(true);
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Bring to life').click();
    await picker.getByRole('button', { name: 'Bob', exact: true }).click();
    await speed.focus();
    await speed.press('ArrowRight');
    await button(page, 'Keep Bob').click();
    await expect(button(page, 'Preview clip')).toBeVisible();
    await button(page, 'Undo').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{
        whole: true,
        ability: 'Automatic',
        clip: { name: 'Bob', speed: 1.25 }
    }]);
    expect(world.objects[0].swim).toBeUndefined();
});

test('try a different motion in landscape and return to Swim without replacing a saved track', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Animate', 'Swing', 'Bring to life']) {
        await button(page, name).click();
    }
    await page.setViewportSize({ width: 568, height: 320 });
    const picker = page.getByRole('dialog', { name: 'Bring to life' });
    await picker.getByRole('button', { name: 'Spin', exact: true }).click();
    await expect(picker.getByText(/replaces Swing/)).toBeVisible();
    await expect(button(page, 'Keep Spin')).toBeInViewport({ ratio: 1, timeout: 1400 });
    await picture(page, 'quick-landscape');
    await button(page, 'Swim').click();
    await expect(page.getByLabel('Swimming preview')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Swing')).toHaveAttribute('aria-pressed', 'true');
});

test('preview a walking recipe, cancel safely, then keep both movement and animation in one undo', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    async function walk() {
        await button(page, 'Bring to life').click();
        await button(page, 'More recipes').click({ timeout: 2500 });
        const recipes = page.getByLabel('Motion recipe', { exact: true });
        await recipes.selectOption('Walk');
        await page.getByLabel('Travel distance', { exact: true }).press('Home');
        await expect(page.getByLabel('Walk preview')).toBeInViewport();
    }
    await walk();
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await expect(button(page, 'Move')).toHaveAttribute('aria-pressed', 'false');
    await walk();
    const preview = await page.getByLabel('Walk preview').boundingBox();
    const pause = await button(page, 'Pause preview').boundingBox();
    expect(pause!.y >= preview!.y + preview!.height || pause!.x >= preview!.x + preview!.width).toBe(true);
    await picture(page, 'walk-recipe');
    await button(page, 'Keep Walk').click();
    await expect(button(page, 'Move')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(button(page, 'Move')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Redo').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(button(page, 'Preview clip')).toBeVisible();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts?.[0].clip?.name).toBe('Walk');
    expect(world.objects[0].abilities?.route[0].x).toBeCloseTo(world.objects[0].x + 1);
});

test('choose a compatible recipe and keep the swim range through release', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'More recipes']) {
        await button(page, name).click();
    }
    const list = page.getByLabel('Motion recipe', { exact: true });
    for (const name of ['Vehicle', 'Door', 'Companion', 'Moving platform', 'Fly', 'Wander', 'Living plant']) {
        await list.selectOption(name);
        await expect(page.getByLabel(name + ' preview', { exact: true })).toBeVisible();
        await expect(button(page, 'Keep ' + name)).toBeEnabled();
    }
    await list.selectOption('Portal');
    await expect(button(page, 'Keep Portal')).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Place another creation');
    await list.selectOption('Swim');
    await page.getByLabel('Personality').selectOption('Social');
    await page.getByLabel('Stay nearby').check();
    await page.getByLabel('Home range', { exact: true }).press('Home');
    await button(page, 'Continue to Swim').click();
    await expect(page.getByLabel('Personality')).toHaveValue('Social');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects[0].swim).toMatchObject({
        mode: 'Stay nearby',
        radius: 1,
        personality: 'Social'
    });
});

test('save a custom recipe, export, preview and reuse a copy without changing the draft', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const open = async () => {
        await button(page, 'Bring to life').click();
        await button(page, 'More recipes').click();
    };
    await open();
    const kind = page.getByLabel('Motion recipe', { exact: true });
    await kind.selectOption('Living plant');
    const sway = page.getByRole('slider', { name: 'Sway' });
    await sway.press('End');
    await button(page, 'My recipes').click({ timeout: 2500 });
    await page.getByLabel('Recipe name').fill('Sea grass');
    await button(page, 'Save recipe').click();
    await expect(button(page, 'Use Sea grass')).toBeVisible();
    await picture(page, 'recipe-library');
    const download = page.waitForEvent('download');
    await button(page, 'Export Sea grass').click();
    const file = await (await download).path();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'My recipes').click();
    await expect(button(page, 'Export Sea grass')).toBeVisible();
    await page.getByLabel('Import recipe').setInputFiles(file);
    await expect(page.getByText('Preview · Sea grass')).toBeVisible();
    await expect(button(page, 'Export Sea grass')).toHaveCount(1);
    await button(page, 'Save a copy').click();
    await expect(button(page, 'Export Sea grass')).toHaveCount(2);
    await button(page, 'Delete Sea grass').first().click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('Recipe deleted.')).toBeVisible();
    await page.reload();
    await open();
    await button(page, 'My recipes').click();
    await button(page, 'Use Sea grass').click();
    await expect(kind).toHaveValue('Living plant');
    await expect(sway).toHaveValue('45');
    await button(page, 'Cancel').click();
    await button(page, 'Powers').click();
    await button(page, 'Animate').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
});

test('board a platform from the workshop and step off without vehicle pedals', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'More recipes']) {
        await button(page, name).click();
    }
    await page.getByLabel('Motion recipe', { exact: true }).selectOption('Moving platform');
    await page.getByLabel('Travel distance', { exact: true }).press('Home');
    await button(page, 'Keep Moving platform').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Move').click();
    await expect(page.getByLabel('Allow a rider')).toBeChecked({ timeout: 2500 });
    await button(page, 'Close settings').click();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    for (const [name, value] of [['X', '0'], ['Z', '8']]) {
        await page.getByRole('spinbutton', { name, exact: true }).fill(value);
    }
    await button(page, 'Place').click();
    await button(page, 'Enter world').click();
    await page.getByRole('button', { name: /^Ride / }).click();
    const exit = page.getByRole('button', { name: /^Step off / });
    await expect(exit).toBeInViewport();
    await expect(button(page, 'Gas')).toHaveCount(0);
    await expect(button(page, 'Movement stick')).toHaveCount(0);
    await picture(page, 'ride-platform');
    await exit.click();
    await expect(exit).toHaveCount(0);
    await expect(page.getByText(/WASD move/).or(button(page, 'Movement stick')).filter({ visible: true }))
        .toBeVisible();
});

test('show the trout a route, step through it and change just one stop', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Place',
            'Build tools',
            'Animate',
            'Draw path'
        ]
    ) {
        await button(page, name).click();
    }
    const surface = page.getByLabel('Motion surface');
    const box = (await surface.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height * .56;
    await page.mouse.move(x - 46, y);
    await page.mouse.down();
    await page.mouse.move(x + 46, y, { steps: 3 });
    await page.mouse.up();
    const first = page.getByLabel('Route point 1', { exact: true });
    const second = page.getByLabel('Route point 2', { exact: true });
    await expect(second).toBeVisible();
    const when = page.getByLabel('Move when');
    await when.selectOption('near');
    await button(page, 'Step').click();
    await expect(first).toHaveAttribute('aria-current', 'true');
    const cancel = button(page, 'Cancel path');
    // A 44px button can cross the panel's rounded clip boundary by a fraction of a pixel.
    await expect(cancel).toBeInViewport({ ratio: .99 });
    await cancel.click({ trial: true });
    await picture(page, 'step');
    await button(page, 'Run path').click();
    await expect(second).toHaveAttribute('aria-current', 'true');
    await button(page, 'Stop').click();
    await button(page, 'Save path').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const before = (await worldFile(page)).world.objects[0].abilities!;
    expect(before.moveNearby).toBe(true);
    await button(page, 'Close').click();
    await button(page, 'Draw path').click();
    await expect(when).toHaveValue('near');
    const marker = (await first.boundingBox())!;
    await page.mouse.move(marker.x + marker.width / 2, marker.y + marker.height / 2);
    await page.mouse.down();
    await page.mouse.move(marker.x + marker.width / 2, marker.y + marker.height / 2 + 32, { steps: 4 });
    await page.mouse.up();
    await picture(page, 'revised');
    await button(page, 'Save path').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const after = (await worldFile(page)).world.objects[0].abilities!;
    expect(after.moveNearby).toBe(true);
    expect(after.route[0]).not.toEqual(before.route[0]);
    expect(after.route.slice(1)).toEqual(before.route.slice(1));
});
