import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, placementPrecision, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('a private workshop survives workspace changes and reload before a single placement', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
    await expect(button(page, 'Place')).toHaveCount(0);
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await depth.press('Home');
    await expect(depth).toHaveValue('1');
    await button(page, 'Draw').click();
    await button(page, 'Build').click();
    await expect(page.getByText('Objects · 0')).toBeVisible();
    await button(page, 'Create').click();
    await button(page, 'Shape').click();
    await expect(depth).toHaveValue('1');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('6');
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await expect(depth).toHaveValue('1');
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'Z' }).fill('4');
    await expect(button(page, 'Preview')).toBeVisible();
    await page.reload();
    await placementPrecision(page);
    await expect(page.getByRole('spinbutton', { name: 'Z' })).toHaveValue('4');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ z: 4, sketch: { depth: 1 } }]);
});

test('draft tools and the source drawing survive a cancelled placement', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Brush').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Paint').click();
    await button(page, 'Place in world').click();
    await button(page, 'Cancel').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Draw').click();
    await expect(button(page, 'Brush')).toHaveAttribute('aria-pressed', 'true');
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(0);
    expect(world.sketch.grid.some(Boolean)).toBe(true);
});

test('inspect all six workshop faces, choose a front and restore the camera after reload', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    const cube = page.getByRole('group', { name: 'View cube' });
    await expect(cube).toBeVisible();
    const view = page.getByLabel('Camera view', { exact: true });
    await expect(view).toHaveText('3D');
    await button(page, 'Side').click();
    await expect(view).toHaveText('Right');
    await button(page, 'Set as front').click();
    await expect(view).toHaveText('Front');
    for (const face of ['Left', 'Back', 'Right', 'Front', 'Bottom', 'Top']) {
        await page.getByLabel('Choose angle').selectOption(face);
        await expect(view).toHaveText(face);
    }
    await page.getByLabel('Choose angle').selectOption('Front top left');
    await expect(view).toHaveText('Front top left');
    await button(page, 'Focus').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    await expect(view).toHaveText('Front');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(view).toHaveText('Front');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].forward).toBe(1);
});

async function checkBlockEdit(page: Page) {
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
    await expect(button(page, 'Reset blocks')).toBeAttached();
}

test('reduced motion reveals a pickable 3D shape and orthographic editing uses its visible face', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    const stage = page.getByLabel('Creation workshop', { exact: true });
    await expect(stage).toBeVisible();
    await button(page, 'Camera').click();
    await button(page, 'Top').click();
    await button(page, 'Done').click();
    await button(page, 'Paint').click();
    await button(page, 'Colour #ffad3c').click();
    await stage.click();
    await checkBlockEdit(page);
    await button(page, 'Camera').click();
    await button(page, 'Orbit').click();
    await button(page, 'Done').click();
    await page.keyboard.press('f');
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('3D');
});

test('the navigation cube and controls leave the model centre clear on resize', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await expect(canvas).toBeVisible();
    for (const [width, height] of [[1366, 768], [820, 1180], [390, 844], [844, 390], [320, 640]]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => canvas.evaluate(centerIsClear)).toBe(true);
        await button(page, 'Focus').click();
        await button(page, 'Camera').click();
        await button(page, '3D').click();
        await button(page, 'Done').click();
    }
});

function centerIsClear(element: Element) {
    const box = element.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
}

test('single pointer Pan moves the model without changing its projection', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Pan').click();
    await button(page, 'Done').click();
    const stage = page.getByLabel('Creation workshop', { exact: true });
    const box = (await stage.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + Math.min(box.width, box.height) * 0.44, y, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Front');
    await button(page, 'Paint').click();
    await button(page, 'Colour #ffad3c').click();
    await stage.click();
    await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    await button(page, 'Focus').click();
    await stage.click();
    await checkBlockEdit(page);
});

test('a mirrored surface edit is one undo step and redrawing offers a non-destructive choice', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    await button(page, 'Paint').click();
    await button(page, 'Fill').click();
    await page.getByLabel('Mirror across').selectOption('Depth');
    await button(page, 'Colour #cc4144').click();
    await page.getByLabel('Creation workshop').click();
    await checkBlockEdit(page);
    await button(page, 'Undo').click();
    await expect(button(page, 'Reset blocks')).toHaveCount(0);
    await button(page, 'Redo').click();
    await button(page, 'Draw').click();
    await button(page, 'Eraser').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Update creation')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'More tools').click();
    await button(page, 'Resume 3D').click();
    await checkBlockEdit(page);
});

test('pulling an outer face grows the workshop and undo returns the original depth', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Sculpt').click();
    await button(page, 'Add').click();
    await page.getByLabel('Stroke shape').selectOption({ label: 'Pull whole face' });
    await page.getByLabel('Creation workshop').click();
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await expect(depth).toHaveValue('7');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('6');
});

test('redrawing a copy puts the original in My library', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Draw').click();
    await button(page, 'Eraser').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Create a copy').click();
    await expect(page.getByRole('status').filter({ hasText: 'Original saved in My library' })).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Workshop originals' })).toBeVisible();
});

test('drag depth in one undo step', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await depth.scrollIntoViewIfNeeded();
    const box = (await depth.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.52, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.86, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(depth).not.toHaveValue('6');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('6');
});

test('place above ground, revise privately and apply in place', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    await page.getByRole('checkbox', { name: 'Grid snap' }).check();
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    await x.fill('3.3');
    await expect(x).toHaveValue('3');
    await page.getByRole('spinbutton', { name: 'Height' }).fill('2');
    await button(page, 'Place').click();
    const before = (await worldFile(page)).world.objects[0];
    await button(page, 'Close').click();
    expect(before).toMatchObject({ height: 2, x: 3 });
    await button(page, 'Build tools').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('End');
    await button(page, 'Apply changes').click();
    expect((await worldFile(page)).world.objects).toMatchObject([{
        id: before.id,
        height: 2,
        x: 3,
        sketch: { depth: 16 }
    }]);
});

test('group two creations and place a separate library collection', async ({ page }) => {
    await page.goto('/#studio');
    for (const x of ['-5', '5']) {
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await button(page, 'Make 3D').click();
        await button(page, 'Place in world').click();
        await placementPrecision(page);
        await page.getByRole('spinbutton', { name: 'X', exact: true }).fill(x);
        await button(page, 'Place').click();
        if (x === '-5') {
            await button(page, 'Build tools').click();
            await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
        }
    }
    await button(page, 'Build tools').click();
    await button(page, 'Select multiple').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Group').click();
    await expect(button(page, 'Ungroup')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await page.getByLabel('Library name').fill('Twin fish');
    await page.getByLabel('Description').fill('Two trout');
    await button(page, 'Save collection').click();
    await expect(page.getByText('Two trout', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Twin fish.*Show actions/ }).click();
    await button(page, 'Place a copy').click();
    await placementPrecision(page);
    await expect(button(page, 'Place')).toBeDisabled();
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('3');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const items = (await worldFile(page)).world.objects;
    expect(items).toHaveLength(4);
    expect(new Set(items.map((item) => item.group)).size).toBe(2);
});

test('place with a disabled external rule and choose its new target', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const source = {
        ...world.objects[0],
        x: -6,
        rules: [{ id: 'switch', trigger: 'Interact', actions: [{ kind: 'Open', target: 'missing' }] }]
    };
    const entry = {
        format: 1,
        kind: 'Creation',
        id: 'switch',
        parent: '',
        folder: 'Links',
        world: { ...world, objects: [source] }
    };
    await page.getByText('My library', { exact: true }).click();
    await expect(button(page, 'Place draft copy')).toBeVisible();
    await page.getByLabel('Import library file').setInputFiles({
        name: 'switch.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(entry))
    });
    await button(page, 'Place a copy').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    const field = page.getByRole('group', { name: 'Interact · Disabled' });
    await field.getByRole('combobox').selectOption(world.objects[0].id);
    await expect(field).toHaveCount(0);
    expect((await worldFile(page)).world.objects[1].rules[0].actions[0].target).toBe(world.objects[0].id);
});

test('restart a private course and return to the same tool and view', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Side').click();
    await button(page, 'Done').click();
    await button(page, 'Paint').click();
    await button(page, 'Test as is').click();
    for (let i = 0; i < 3; i++) {
        await button(page, 'Restart').click();
    }
    await button(page, 'Back').click();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Right');
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Try Drive').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Place in world')).toBeVisible();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});

test('return from Test as is with the unsaved part selection intact', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Parts').click();
    await page.getByLabel('Select painted columns').click();
    await page.getByLabel('Part name').fill('Rotor');
    await expect(button(page, 'Create part')).toBeEnabled();
    await button(page, 'Test as is').click();
    await button(page, 'Back').click();
    await expect(button(page, 'Parts')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Part name')).toHaveValue('Rotor');
    await expect(button(page, 'Create part')).toBeEnabled();
});

test('switch graphics quality without moving the workshop camera', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    await openEditorSettings(page);
    const quality = page.getByLabel('Graphics quality');
    for (const option of ['Low', 'Medium', 'High', 'Ultra', 'Automatic', 'Low']) {
        await quality.selectOption(option);
    }
    await button(page, 'Close').click();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Front');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await openEditorSettings(page);
    await expect(quality).toHaveValue('Low');
    const canvas = page.getByLabel('Fjordfall landscape');
    const scale = () => canvas.evaluate((node: HTMLCanvasElement) => node.width / node.clientWidth);
    await expect.poll(scale).toBeCloseTo(.7, 1);
    const errors: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && /shader|WebGL/i.test(message.text())) {
            errors.push(message.text());
        }
    });
    await quality.selectOption('Ultra');
    await expect.poll(scale).toBeGreaterThan(.9);
    await button(page, 'Close').click();
    await button(page, 'View').click();
    await canvas.screenshot({ path: test.info().outputPath('ultra-cove.png') });
    expect(errors).toEqual([]);
});

test('find a guided boat, edit it and remember completed learning after reload', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    const help = page.getByRole('dialog', { name: 'Field guide' });
    await help.getByRole('searchbox').fill('pinch');
    await expect(help.getByText(/two fingers/i).first()).toBeVisible();
    await help.getByRole('searchbox').fill('');
    await button(page, 'Start boat').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Draw').click();
    await button(page, 'Eraser').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Create a copy').click();
    await expect(page.getByRole('status').filter({ hasText: 'Original saved in My library' })).toBeVisible();
    await button(page, 'Dismiss notice').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Float').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Boat complete')).toBeVisible();
    await page.reload();
    await button(page, 'Help').click();
    await expect(help.getByText('Boat complete')).toBeVisible();
});
test('open creation actions by keyboard and keep unsaved work when hiding tools', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await canvas.press('Shift+F10');
    const actions = page.getByRole('dialog', { name: 'Creation actions' });
    await actions.getByRole('button', { name: 'Paint' }).click();
    await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Parts').click();
    await page.getByLabel('Select painted columns').click();
    await page.getByLabel('Part name').fill('Fin');
    await button(page, 'Hide tools').click();
    await button(page, 'Parts').click();
    await expect(page.getByLabel('Part name')).toHaveValue('Fin');
});

test('a flight challenge survives a private flight and a long press opens tools', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await button(page, 'Play quick tour').click();
    await button(page, 'Skip tour').click();
    await button(page, 'Help').click();
    await button(page, 'Start flight').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(page.getByRole('dialog', { name: 'Creation actions' })).toBeVisible();
    await page.mouse.up();
    await button(page, 'Close').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Fly').click();
    await button(page, 'Try Fly').click();
    await button(page, 'Keep ability').click();
    await expect(page.getByText(/Flight · Choose spot/)).toBeVisible();
});

test('challenge hints leave all workspace controls clickable', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await button(page, 'Start door').click();
    await button(page, 'Make 3D').click();
    const door = page.getByLabel('Object name');
    await door.fill('Garden door');
    await door.press('Enter');
    await expect(button(page, 'Undo')).toBeEnabled();
    for (const [width, height] of [[1440, 900], [960, 700], [820, 1180], [390, 844], [844, 390], [320, 640]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Draw', 'Test as is', 'Build', 'Undo', 'Help', 'Worlds']) {
            expect(
                await button(page, name).first().evaluate((node) => {
                    const box = node.getBoundingClientRect();
                    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
                }),
                name + ' at ' + width
            ).toBe(true);
        }
    }
});

test('hold completion until durable and never count an unrelated duplicate', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Help').click();
    await button(page, 'Start boat').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Float').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Place in world').click();
    await expect(button(page, 'Preview')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Place').click();
    const progress = page.getByRole('banner').getByRole('status');
    await expect(progress).toContainText('Saving copy');
    await expect(progress).not.toHaveAttribute('aria-live', 'off');
    await expect(button(page, 'Boat complete')).toHaveCount(0);
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await button(page, 'Boat complete').click();
    await button(page, 'Help').click();
    await button(page, 'Start boat').click();
    await button(page, 'Build').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Shape').click();
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Make a copy').click();
    await button(page, 'Water').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(button(page, 'Boat complete')).toHaveCount(0);
});

for (const dismiss of [false, true]) {
    test(
        'wait for the saved challenge before Play ' +
            (dismiss ? 'after dismissing the hint' : 'with hint visible'),
        async ({ page }) => {
            await page.goto('/#studio');
            await button(page, 'Help').click();
            await button(page, 'Start boat').click();
            await button(page, 'Make 3D').click();
            await button(page, 'Powers').click();
            await button(page, 'Abilities').click();
            await button(page, 'Float').click();
            await button(page, 'Keep ability').click();
            await button(page, 'Place in world').click();
            await expect(button(page, 'Preview')).toBeVisible();
            await page.evaluate(holdWorldSave, false);
            await button(page, 'Place').click();
            await expect(button(page, 'Saving')).toBeVisible();
            await expect(button(page, 'Enter world')).toBeHidden();
            await page.evaluate(holdWorldSave, true);
            await expect(button(page, 'Enter world')).toBeDisabled();
            await expect(button(page, 'Saving')).toBeVisible();
            if (dismiss) {
                await page.getByTitle('Dismiss challenge').click();
            }
            await page.evaluate(async () => {
                document.dispatchEvent(new Event('release-save'));
                await navigator.locks.request('fjordfall-worlds', () => {});
            });
            await button(page, 'Enter world').click();
            await expect(button(page, 'Edit world')).toBeVisible();
            const reader = await page.context().newPage();
            try {
                await reader.goto('/#studio');
                // A second tab loads the saved world while the first is still rendering Play.
                await expect(button(reader, 'Build').or(button(reader, 'Edit world')))
                    .toBeVisible({ timeout: 30000 });
                if (await button(reader, 'Edit world').isVisible()) {
                    await button(reader, 'Edit world').click();
                }
                await button(reader, 'Build').click();
                await expect(button(reader, 'Creation 1')).toBeVisible();
                await button(reader, 'Help').click();
                await expect(reader.getByRole('dialog', { name: 'Field guide' }).getByText('Boat complete'))
                    .toBeVisible();
            }
            finally {
                await reader.close();
            }
        }
    );
}

test('switch shape presets, undo and keep the chosen shape after reload', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    const shape = page.getByRole('combobox', { name: 'Shape preset', exact: true });
    await shape.selectOption('Bevel');
    await shape.selectOption('Round');
    await button(page, 'Undo').click();
    await expect(shape).toHaveValue('Bevel');
    await button(page, 'Redo').click();
    await expect(shape).toHaveValue('Round');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await expect(shape).toHaveValue('Round');
    await shape.scrollIntoViewIfNeeded();
    const bar = await button(page, 'Hide tools').boundingBox();
    const tab = await button(page, 'Shape').boundingBox();
    expect(
        tab!.x + tab!.width <= bar!.x || bar!.x + bar!.width <= tab!.x ||
            tab!.y + tab!.height <= bar!.y || bar!.y + bar!.height <= tab!.y
    ).toBe(true);
    await picture(page, 'shape-presets');
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await depth.press('ArrowRight');
    await expect(depth).toHaveValue('7');
    await expect(shape).toHaveValue('Round');
    await shape.selectOption('Block');
    await page.getByText('Advanced', { exact: true }).click();
    await expect(button(page, 'Reset blocks')).toHaveCount(0);
});

test('resize Puffy and Hollow, preserving the shell on reload and reverting to flat when shallow', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    const shape = page.getByLabel('Shape preset');
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await shape.selectOption('Puffy', { timeout: 2000 });
    await depth.press('ArrowRight');
    await expect(shape).toHaveValue('Puffy');
    await shape.selectOption('Hollow');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await expect(shape).toHaveValue('Hollow');
    await depth.press('ArrowLeft');
    await expect(shape).toHaveValue('Hollow');
    await depth.press('ArrowLeft');
    await depth.press('ArrowLeft');
    await expect(shape).toHaveValue('Hollow');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('5');
    await shape.selectOption('Round');
    await depth.press('ArrowLeft');
    await expect(shape).toHaveValue('Round');
    await depth.press('Home');
    await expect(shape).toHaveCount(0);
    await page.getByText('Advanced', { exact: true }).click();
    await expect(button(page, 'Reset blocks')).toHaveCount(0);
});

test('sculpt a mirrored ridge in one undo step, restore strength and switch to a carving tool', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Camera').click();
    await button(page, 'Front').click();
    await button(page, 'Done').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Sculpt').click();
    const shape = page.getByLabel('Stroke shape');
    const pull = button(page, 'Pull');
    await expect(pull).toHaveAttribute('aria-pressed', 'true');
    const strength = page.getByLabel('Sculpt strength');
    await strength.selectOption('2');
    await page.getByLabel('Mirror across').selectOption('Depth');
    await page.getByLabel('Creation workshop').click();
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await expect(depth).toHaveValue('10');
    await button(page, 'Undo').click();
    await expect(depth).toHaveValue('6');
    await button(page, 'Redo').click();
    await expect(depth).toHaveValue('10');
    await button(page, 'Edit details').click();
    await button(page, 'Sculpt').click();
    await pull.click();
    await expect(strength).toHaveValue('2');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Shape').click();
    await expect(pull).toHaveAttribute('aria-pressed', 'true');
    await expect(strength).toHaveValue('2');
    await button(page, 'Remove').click();
    await expect(shape).toHaveValue('Brush');
    await shape.selectOption('Carve');
    await page.getByLabel('Brush size').selectOption('3');
    await expect(strength).toHaveValue('2');
    await shape.selectOption('Flatten');
    await button(page, 'Smooth').click();
    await button(page, 'Push').click();
    await expect(page.getByLabel('Brush size')).toHaveValue('3');
    await button(page, 'Paint').click();
    await expect(button(page, 'Brush')).toHaveAttribute('aria-pressed', 'true');
    await expect(strength).toHaveCount(0);
});
