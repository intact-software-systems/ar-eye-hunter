import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { hasDrawingAndWater, loseGraphicsContext } from './rendering-checks.ts';
import { button, drawInQuickWorld, picture, swimDialog, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function expectTroutInWater(page: Page) {
    const preview = page.getByLabel('Swimming preview');
    await expect.poll(async () => {
        const png = await preview.screenshot();
        return page.evaluate(hasDrawingAndWater, { bytes: png.toString('base64'), drawing: 'trout' as const });
    }, { timeout: 6000 }).toBe(true);
}

test('release a swimming copy and keep the original drawing private', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Place in world')).toBeVisible();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await button(page, 'Pause preview').click();
    await picture(page, 'swim');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await expect(page.getByLabel('Translucent placement preview')).toBeVisible();
    await picture(page, 'lagoon');
    await button(page, 'Back').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await picture(page, 'shore');
    await button(page, 'Follow fish').click();
    await expect(button(page, 'Return to shore')).toBeVisible();
    const photo = button(page, 'Photo mode');
    await expect(photo).toBeInViewport({ ratio: 1, timeout: 2000 });
    await picture(page, 'follow-controls');
    await photo.click();
    await expect(page.getByLabel('Photo preview')).toBeVisible();
    await button(page, 'Resume').click();
    await expect(photo).toBeFocused();
    await button(page, 'Become fish').click();
    await expect(button(page, 'Dive')).toBeVisible();
    await picture(page, 'become');
    await button(page, 'Return to shore').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.terrain?.edits['13,-1,37']).toBe('Wood');
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].swim?.mode).toBe('Free swim');
    await button(page, 'Fjordfall · 0 objects').click();
    await expect(button(page, 'Play in world')).toBeVisible();
    const original = await worldFile(page);
    expect(original.world.objects).toEqual([]);
    expect(original.world.sketch).toEqual(world.objects[0].sketch);
});

test('adjust speed without replacing the preview graphics context', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await expect(page.getByText(/Your copy needs water/)).toBeInViewport({ timeout: 1600 });
    await picture(page, 'why-world');
    const canvas = page.getByLabel('Swimming preview');
    await canvas.evaluate((node: HTMLCanvasElement) => {
        const getContext = node.getContext.bind(node);
        node.getContext = ((...args: Parameters<HTMLCanvasElement['getContext']>) => {
            node.dataset.reopened = 'true';
            return getContext(...args);
        }) as HTMLCanvasElement['getContext'];
    });
    const speed = page.getByRole('dialog').getByRole('slider');
    await speed.press('ArrowRight');
    await speed.press('ArrowRight');
    await expect(speed).toHaveValue('4');
    await button(page, 'Stay nearby').click();
    await expect(canvas).not.toHaveAttribute('data-reopened', 'true', { timeout: 800 });
});

test('choose a fjord, set a swim loop and keep building', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await button(page, 'Choose world').click();
    await button(page, 'New Fjordfall').click();
    await button(page, 'Set swim path').click();
    await button(page, 'Add left').click();
    await button(page, 'Dive').click();
    await button(page, 'Add right').click();
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const path = page.getByLabel('Path from above');
    expect(await path.locator('polyline').evaluate((line) => line.getBoundingClientRect().width)).toBeGreaterThan(18);
    await picture(page, 'route');
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    await expect(button(page, 'Enter world')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Fjordfall');
    expect(world.name).toBe('Fjordfall 2');
    const swimmer = world.objects[0];
    expect(swimmer.swim?.mode).toBe('Follow path');
    expect(swimmer.swim?.route).toEqual([{ x: swimmer.x - 1, z: swimmer.z, depth: .12 }, {
        x: swimmer.x - 1,
        z: swimmer.z,
        depth: .32
    }, { x: swimmer.x, z: swimmer.z, depth: .32 }]);
    await button(page, 'Close').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world).toEqual({ ...world, objects: [] });
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    expect((await worldFile(page)).world).toEqual(world);
});

test('return to the saved lagoon and release another independent swimmer', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    for (const choice of ['Archipelago', 'Archipelago · 1 object']) {
        await button(page, 'Play in world').click();
        await button(page, 'Swim').click();
        await button(page, 'Choose world').click();
        await button(page, choice).click();
        await button(page, 'Release fish').click();
        await button(page, 'Edit world').click();
        if (choice === 'Archipelago') {
            await button(page, 'Worlds').click();
            await button(page, 'Fjordfall · 0 objects').click();
        }
    }
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [a, b] = world.objects;
    expect(a.id).not.toBe(b.id);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(4.4);
});

test('a fish guide is never paint and the first stroke still undoes', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Trace this').click();
    const canvas = page.getByLabel('Drawing canvas');
    await picture(page, 'trace');
    await canvas.click();
    await button(page, 'Hide guide').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.sketch.grid.filter(Boolean)).toHaveLength(1);
});

test('edit a released swimmer directly from Play', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await page.getByLabel('Personality').selectOption('Playful');
    await page.getByLabel('Rest between swims').check();
    await page.getByLabel('Swim time').press('Home');
    await expect(button(page, 'Choose world')).toBeInViewport({ ratio: .99, timeout: 1500 });
    await picture(page, 'swim-schedule');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Release fish').click();
    await button(page, 'Edit fish').click();
    await button(page, 'Powers').click();
    await expect(page.getByLabel('Swim time')).toHaveValue('1');
    await page.getByLabel('Rest time').press('End');
    await expect(page.getByLabel('Personality')).toHaveValue('Playful');
    await page.getByLabel('Personality').selectOption('Lazy');
    await button(page, 'Apply changes').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].swim?.personality).toBe('Lazy');
    expect(world.objects[0].swim?.schedule).toEqual({ activeSeconds: 1, restSeconds: 120 });
    await button(page, 'Close').click();
    await button(page, 'Resume play').click();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Enter world')).toBeVisible();
    await expect(button(page, 'Resume play')).toHaveCount(0);
    await button(page, 'Enter world').click();
    await button(page, 'Edit fish').click();
    await button(page, 'Powers').click();
    await page.getByLabel('Rest between swims').uncheck();
    await expect(page.getByLabel('Rest time')).toHaveCount(0);
    await button(page, 'Draw').click();
    await expect(button(page, 'Enter world')).toBeVisible();
    await expect(button(page, 'Resume play')).toHaveCount(0);
});

test('looking at destinations preserves the loop on return to the same world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'New Fjordfall',
            'Set swim path',
            'Add left',
            'Back',
            'New Fjordfall'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Undo point')).toBeEnabled({ timeout: 1000 });
    await button(page, 'Back').click();
    await button(page, 'Archipelago').click();
    await expect(button(page, 'Set swim path')).toBeVisible();
    await button(page, 'Back').click();
    await button(page, 'New Fjordfall').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    await expect(button(page, 'Enter world')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].swim?.route).toHaveLength(1);
});

test('move a swim loop to a clear spot and undo a turn before release', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Set swim path',
            'Add left'
        ]
    ) {
        await button(page, action).click();
    }
    await button(page, 'Position').click();
    const original = await page.getByLabel('Release position').innerText();
    expect(original).toMatch(/Near shore|Open water/);
    await button(page, 'Next spot').click();
    const next = await page.getByLabel('Release position').innerText();
    expect(next).not.toBe(original);
    await button(page, 'Undo placement').click();
    await expect(page.getByLabel('Release position')).toHaveText(original);
    await button(page, 'Next spot').click();
    await button(page, 'Turn fish').click();
    await button(page, 'Turn fish').click();
    await button(page, 'Undo placement').click();
    await expect(button(page, 'Release fish')).toBeInViewport({ ratio: 1, timeout: 900 });
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true })).toBeInViewport({
        ratio: 1,
        timeout: 900
    });
    await picture(page, 'placement');
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    await expect(button(page, 'Enter world')).toBeVisible();
    const { world } = await worldFile(page);
    const fish = world.objects[0];
    expect(next).toContain(fish.x + ', ' + fish.z);
    expect(fish.turns).toBe(1);
    expect(fish.swim?.route).toEqual([{ x: fish.x, z: fish.z + 1, depth: .12 }]);
});

test('add another swimmer from Play with preview, cancel and one undo', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Release fish').click();
    await button(page, 'Add another').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Add another').click();
    await button(page, 'Turn fish').click();
    await expect(button(page, 'Release fish')).toHaveCSS('background-color', 'rgb(96, 237, 195)', {
        timeout: 800
    });
    const size = page.viewportSize()!;
    const shore = () =>
        page.screenshot({ clip: { x: size.width - 10, y: Math.round(size.height * .36), width: 10, height: 200 } });
    const renderFrames = (count: number) =>
        page.evaluate((count) =>
            new Promise<void>((resolve) => {
                let frames = 0;
                function next() {
                    if (++frames === count) {
                        resolve();
                    }
                    else {
                        requestAnimationFrame(next);
                    }
                }
                requestAnimationFrame(next);
            }), count);
    // The 7x7 terrain window can finish one pending chunk per animation frame.
    await renderFrames(52);
    const before = await shore();
    await page.keyboard.down('KeyD');
    await renderFrames(8);
    await page.keyboard.up('KeyD');
    expect(before.equals(await shore())).toBe(true);
    await button(page, 'Undo placement').click();
    await expect(page.getByLabel('Translucent placement preview')).toBeVisible();
    await picture(page, 'repeat');
    await button(page, 'Turn fish').click();
    await button(page, 'Release fish').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [first, second] = world.objects;
    expect(second.id).not.toBe(first.id);
    expect(second.turns).toBe((first.turns + 1) % 4);
    expect(second.swim).toEqual(first.swim);
    expect(second.sketch).toEqual(first.sketch);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual([first]);
});

test('compare illustrated swim destinations with the swimmer in sight and check a dry world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Blank world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Highlands');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Play in world').click();
    await button(page, 'Swim').click();
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').scrollIntoViewIfNeeded();
    await expect(button(page, 'Archipelago').getByRole('img')).toBeInViewport();
    await expect(button(page, 'New Fjordfall').getByRole('img')).toBeInViewport();
    const dry = button(page, 'Blank world · 0 objects');
    await expect(dry.getByRole('img')).toBeVisible();
    await expect(dry).toBeDisabled();
    await expect(dry).toContainText('No clear water');
    await expect(page.getByLabel('Swimming preview')).toBeInViewport();
    await picture(page, 'destinations');
    await button(page, 'Archipelago').click();
    await expect(button(page, 'Release fish')).toBeEnabled();
});

test('release in the island chosen before drawing and undo without losing the sketch', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    for (const action of ['Cancel', 'Release fish']) {
        await button(page, 'Play in world').click();
        await button(page, 'Swim').click();
        await button(page, 'Choose world').click();
        await button(page, 'This world · Archipelago').click();
        await button(page, action).click();
    }
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.name).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch).toEqual(world.sketch);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    const undone = (await worldFile(page)).world;
    expect(undone.id).toBe(world.id);
    expect(undone.objects).toHaveLength(0);
    expect(undone.sketch).toEqual(world.sketch);
    await button(page, 'Close').click();
    await button(page, 'Create').click();
    await expect(button(page, 'Play in world')).toBeVisible();
});

test('move the fish on the release map and undo the drag in one step', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago'
        ]
    ) {
        await button(page, name).click();
    }
    await swimDialog(page).getByRole('button', { name: 'Choose spot', exact: true }).click();
    await button(page, 'Position').click();
    const position = page.getByLabel('Release position');
    const original = await position.innerText();
    const map = page.getByLabel('Release map', { exact: true });
    await expect(map).toBeInViewport();
    await map.click({ position: { x: 10, y: 10 } });
    await expect(page.getByText('Choose water in the lagoon.')).toBeVisible();
    await expect(position).toHaveText(original);
    await expect(button(page, 'Undo placement')).toBeDisabled();
    const box = (await map.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + box.width / 41, y, { steps: 4 });
    await page.mouse.up();
    await expect(position).not.toHaveText(original);
    await picture(page, 'release-map');
    await button(page, 'Undo placement').click();
    await expect(position).toHaveText(original);
    await expect(button(page, 'Undo placement')).toBeDisabled();
    await map.focus();
    await page.keyboard.press('ArrowRight');
    await expect(position).not.toHaveText(original);
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects[0].x).toBe(14.5);
});

test('tap the 3D preview at two depths and save the loop', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Set swim path'
        ]
    ) {
        await button(page, name).click();
    }
    const overlay = page.getByLabel('Edit loop in 3D');
    await expect(overlay).toBeVisible();
    const box = (await overlay.boundingBox())!;
    await overlay.click({ position: { x: 3, y: 3 } });
    await expect(page.getByText('Keep the swim path in open water.')).toBeVisible();
    await expect(overlay).toBeVisible();
    await expect(button(page, 'Undo point')).toBeDisabled();
    await overlay.click({ position: { x: box.width / 2 + box.height / 8, y: box.height / 2 } });
    await expect(page.getByText('Swim loop · 1/32 points')).toBeVisible();
    await button(page, 'Dive').click();
    await overlay.click({ position: { x: box.width / 2, y: box.height * .43 } });
    await expect(overlay.locator('circle')).toHaveCount(4);
    await picture(page, 'loop-3d');
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const fish = (await worldFile(page)).world.objects[0];
    const route = fish.swim!.route;
    expect(route.map((p) => p.depth)).toEqual([.12, .32, .32]);
    expect(route[0].x).toBeGreaterThan(fish.x);
    expect(route[2].z).toBeLessThan(fish.z);
});

test('keep a right-facing drawing facing right when trying suggested parts', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Drawing options').press('Enter');
    await button(page, 'Select area').press('Enter');
    await button(page, 'Flip').press('Space');
    await button(page, 'Apply selection').press('Enter');
    for (const name of ['Make 3D', 'Play in world', 'Swim', 'Try suggested parts']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Flip copy')).not.toBeChecked();
    await expect(page.getByText('Head on the right')).toBeVisible();
});

test('painting over the trout pupil hides the Eye suggestion until Undo', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Shape',
            'Edit details',
            'Edit six views',
            'Face'
        ]
    ) {
        await button(page, name).click();
    }
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    await views.getByRole('button', { name: 'Colour #12151c' }).click();
    const expand = button(page, 'Expand Back');
    await expect(expand).toContainText('Drawing side');
    await expand.click();
    const drawing = views.getByLabel('Back blocks', { exact: true });
    // From the first block of the dorsal fin (31, 24) to the pupil (14, 33) on the drawing grid.
    for (let step = 0; step < 17; step++) {
        await drawing.press('ArrowLeft');
    }
    for (let step = 0; step < 9; step++) {
        await drawing.press('ArrowDown');
    }
    await drawing.press('Enter');
    await button(page, 'Done').click();

    const eye = page.getByRole('checkbox', { name: 'Eye', exact: true });
    for (const name of ['Play in world', 'Swim', 'Try suggested parts']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Dorsal fin')).toBeChecked();
    await expect(eye).toHaveCount(0);
    await button(page, 'Pause preview').click();
    await expectTroutInWater(page);
    await picture(page, 'painted-eye');
    for (const name of ['Cancel', 'Undo', 'Play in world', 'Swim', 'Try suggested parts']) {
        await button(page, name).click();
    }
    await expect(eye).toBeChecked();
});

test('try suggested swimmer parts, revert and release only the chosen changes', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world']) {
        await button(page, name).click();
    }
    await expect(page.getByText('That tail looks ready to swim.')).toBeVisible();
    await button(page, 'Swim').click();
    await button(page, 'Try suggested parts').click();
    await expect(page.getByLabel('Wood · lighter')).not.toBeChecked();
    const choose = button(page, 'Choose world');
    await expect(choose).toBeInViewport({ ratio: 1 });
    const primary = (await choose.boundingBox())!;
    expect(primary.height).toBeGreaterThanOrEqual(44);
    for (const name of ['Free swim', 'Stay nearby']) {
        const mode = button(page, name);
        await expect(mode).toBeInViewport({ ratio: 1 });
        const bounds = (await mode.boundingBox())!;
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect.soft(bounds.y + bounds.height, name).toBeLessThanOrEqual(primary.y);
    }
    const viewport = page.viewportSize()!;
    if (viewport.width === 390) {
        await page.setViewportSize({ width: 320, height: 568 });
        await button(page, 'Stay nearby').click();
        await expect(button(page, 'Stay nearby')).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Free swim').click();
        await expect(button(page, 'Free swim')).toHaveAttribute('aria-pressed', 'true');
        await choose.click({ trial: true });
        await page.setViewportSize(viewport);
    }
    await expect(page.getByText('Head on the left')).toBeVisible();
    await page.getByLabel('Flip copy').check();
    await expect(page.getByText('Head on the right')).toBeVisible();
    await expect(page.getByText('Flip mirrors the copy. Your drawing stays the same.')).toBeVisible();
    await button(page, 'Pause preview').click();
    await expectTroutInWater(page);
    await picture(page, 'flipped-swimmer');
    await page.getByLabel('Flip copy').uncheck();
    await expect(button(page, 'Choose world')).toBeInViewport({ ratio: .95 });
    await page.getByLabel('Dorsal fin').uncheck();
    await page.getByLabel('Round edges').check();
    await button(page, 'Use whole shape').click();
    await expect(page.getByLabel('Round edges')).toHaveCount(0);
    await button(page, 'Try suggested parts').click();
    await expect(page.getByLabel('Dorsal fin')).toBeChecked();
    await page.getByLabel('Eye', { exact: true }).uncheck();
    await page.getByLabel('Round edges').check();
    await page.getByLabel('Wood · lighter').check();
    await picture(page, 'suggested-parts');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const { world } = await worldFile(page);
    expect(world.objects[0].material).toBe('Wood');
    expect(world.objects[0].parts?.map((p) => p.name)).toEqual(['Tail', 'Dorsal fin']);
    expect(Object.keys(world.objects[0].sketch.overrides).length).toBeGreaterThan(0);
    await button(page, 'Fjordfall · 0 objects').click();
    const original = await worldFile(page);
    expect(original.world.sketch.overrides).toEqual({});
    expect(original.world.sketch.grid).toEqual(world.objects[0].sketch.grid);
});

test('feed from Follow then resume swimming without saving a meal', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Follow fish'
        ]
    ) {
        await button(page, name).click();
    }
    const feed = button(page, 'Feed fish');
    await feed.click();
    await expect(feed).toBeDisabled();
    await expect(page.getByText('Swimming up for food…')).toBeVisible();
    await picture(page, 'feeding');
    await expect(page.getByText('Fed! Resting for a moment.')).toBeVisible({ timeout: 12000 });
    await expect(feed).toBeEnabled({ timeout: 12000 });
    await feed.click();
    await button(page, 'Become fish').click();
    await expect(feed).toHaveCount(0);
    await expect(page.getByText('Swimming up for food…')).toHaveCount(0);
    await button(page, 'Return to shore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].swim).toEqual({ personality: 'Curious', mode: 'Free swim', radius: 6, route: [] });
});

test('a playful fish jumps and returns to feeding range', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Personality').selectOption('Playful');
    for (const name of ['Choose world', 'Archipelago', 'Release fish', 'Follow fish']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Landing…')).toBeVisible({ timeout: 15000 });
    await expect(button(page, 'Landing…')).toBeDisabled();
    await picture(page, 'jump');
    await expect(button(page, 'Feed fish')).toBeEnabled({ timeout: 10000 });
    await button(page, 'Feed fish').click();
    await expect(page.getByText('Swimming up for food…')).toBeVisible();
});

test('restore a lost preview without losing the selected personality or placement', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim']) {
        await button(page, name).click();
    }
    await page.getByLabel('Personality').selectOption('Social');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Turn fish').click();
    const preview = page.getByLabel('Translucent placement preview');
    await preview.evaluate(loseGraphicsContext);
    await expect(button(page, 'Retry preview')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await expect(button(page, 'Retry preview')).toBeHidden();
    await expect(preview).toBeVisible();
    await button(page, 'Undo placement').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const { world } = await worldFile(page);
    expect(world.objects[0].swim?.personality).toBe('Social');
    expect(world.objects[0].turns).toBe(0);
});

test('retry a preview when the browser initially refuses its graphics context', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await page.evaluate(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (
            this: HTMLCanvasElement,
            ...args: Parameters<HTMLCanvasElement['getContext']>
        ) {
            if (this.getAttribute('aria-label') === 'Swimming preview' && args[0] === 'webgl2') {
                return null;
            }
            return get.apply(this, args);
        } as HTMLCanvasElement['getContext'];
        document.addEventListener('allow-preview', () => {
            HTMLCanvasElement.prototype.getContext = get;
        }, { once: true });
    });
    await button(page, 'Play in world').click();
    await expect(button(page, 'Retry preview')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('allow-preview')));
    await button(page, 'Retry preview').click();
    await expect(button(page, 'Retry preview')).toBeHidden();
    await button(page, 'Swim').click();
    await expect(button(page, 'Choose world')).toBeVisible();
});

async function startIslandLoop(page: Page) {
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Set swim path',
            'Add left'
        ]
    ) {
        await button(page, name).click();
    }
}

test('move a loop handle, undo once, then adjust it with keys and keep the other points', async ({ page }) => {
    await page.goto('/#studio');
    await startIslandLoop(page);
    await button(page, 'Away').click();
    await button(page, 'Add right').click();
    const overlay = page.getByLabel('Edit loop in 3D');
    const handle = button(page, 'Move point 1');
    await expect(handle).toBeVisible();
    await overlay.scrollIntoViewIfNeeded();
    const point = async () => {
        const b = (await handle.boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const origin = await point();
    await page.mouse.move(origin.x, origin.y);
    await page.mouse.down();
    await page.mouse.move(origin.x - 17, origin.y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await point()).x).toBeLessThan(origin.x - 6);
    await expect(page.getByText('Swim loop · 3/32 points')).toBeVisible();
    await button(page, 'Undo point').click();
    await expect.poll(async () => (await point()).x).toBeCloseTo(origin.x, 0);
    await handle.press('ArrowLeft');
    const dialog = page.getByRole('dialog');
    const picker = page.getByRole('combobox', { name: 'Point to move' });
    expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await dialog.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await picture(page, 'move-loop');
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const fish = (await worldFile(page)).world.objects[0];
    expect(fish.swim?.route).toEqual([{ x: fish.x - 1.5, z: fish.z, depth: .12 }, {
        x: fish.x - 1,
        z: fish.z - 1,
        depth: .12
    }, { x: fish.x, z: fish.z - 1, depth: .12 }]);
});
test('tap to move a loop point, reject land and retry without adding points', async ({ page }) => {
    await page.goto('/#studio');
    await startIslandLoop(page);
    const overlay = page.getByLabel('Edit loop in 3D');
    await button(page, 'Move point 1').click();
    await overlay.click({ position: { x: 3, y: 3 } });
    await expect(page.getByText('Keep the swim path in open water.')).toBeVisible();
    const box = (await overlay.boundingBox())!;
    await overlay.click({ position: { x: box.width / 2 + box.height / 8, y: box.height / 2 } });
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const fish = (await worldFile(page)).world.objects[0];
    expect(fish.swim?.route).toHaveLength(1);
    expect(fish.swim!.route[0].x).toBeGreaterThan(fish.x);
});

test('pick a covered dive point, rotate and undo the move in the new orientation', async ({ page }, info) => {
    await page.goto('/#studio');
    await startIslandLoop(page);
    await button(page, 'Dive').click();
    const choice = page.getByRole('combobox', { name: 'Point to move' });
    await choice.selectOption({ label: 'Point 1 · 0.12 m' });
    const handle = button(page, 'Move point 1');
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await handle.click({ trial: true });
    const overlay = page.getByLabel('Edit loop in 3D');
    const rect = (await overlay.boundingBox())!;
    const position = { x: rect.width / 2 + rect.height / 8, y: rect.height / 2 };
    if (info.project.use.hasTouch) {
        await overlay.tap({ position });
    }
    else {
        await overlay.click({ position });
    }
    await expect(choice).toHaveValue('');
    await button(page, 'Turn fish').click();
    await button(page, 'Undo point').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true }).click();
    const fish = (await worldFile(page)).world.objects[0];
    expect(fish.swim?.route).toEqual([.12, .32].map((depth) => ({ x: fish.x, z: fish.z + 1, depth })));
});
test('cancel a loop drag without changing the route or adding an undo step', async ({ page }) => {
    await page.goto('/#studio');
    await startIslandLoop(page);
    const handle = button(page, 'Move point 1');
    await handle.scrollIntoViewIfNeeded();
    const rect = (await handle.boundingBox())!;
    await handle.evaluate((node) =>
        node.addEventListener(
            'pointerdown',
            (event) => node.setAttribute('data-pointer', String((event as PointerEvent).pointerId)),
            { once: true }
        )
    );
    await page.mouse.move(rect.x + 12, rect.y + 12);
    await page.mouse.down();
    await page.mouse.move(rect.x + 40, rect.y + 12, { steps: 3 });
    await handle.dispatchEvent('pointercancel', { pointerId: Number(await handle.getAttribute('data-pointer')) });
    await page.mouse.up();
    await button(page, 'Undo point').click();
    await expect(button(page, 'Undo point')).toBeDisabled();
});

test('the orange trout stays vivid against blue-green water in a paused preview', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim', 'Pause preview']) {
        await button(page, action).click();
    }
    await expectTroutInWater(page);
    await picture(page, 'water-colour');
});

for (const landscape of ['Snowlands', 'Sky Islands']) {
    test('release a trout in ' + landscape + ' and reopen the saved water', async ({ page }) => {
        await page.goto('/#studio');
        for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim', 'Choose world']) {
            await button(page, action).click();
        }
        await expect(button(page, landscape)).toBeVisible({ timeout: 2500 });
        await picture(page, 'swim-worlds');
        await button(page, landscape).click();
        await button(page, 'Release fish').click();
        await expect(button(page, 'Follow fish')).toBeVisible();
        await picture(page, landscape.replace(' ', '-'));
        await button(page, 'Edit world').click();
        await page.reload();
        const { world } = await worldFile(page);
        expect(world.terrain?.landscape).toBe(landscape);
        expect(world.objects[0].swim?.mode).toBe('Free swim');
    });
}

test('keep fish actions clear of the island skyline, reticle and movement controls when rotating', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Follow fish')).toBeVisible();
    const size = page.viewportSize()!;
    for (
        const viewport of [size, { width: 320, height: 568 }, { width: 568, height: 320 }, { width: 844, height: 390 }]
    ) {
        await page.setViewportSize(viewport);
        for (const name of ['Follow fish', 'Become fish', 'Add another', 'Edit fish']) {
            const action = button(page, name);
            await expect(action).toBeInViewport({ ratio: 1 });
            const rect = (await action.boundingBox())!;
            expect(rect.height).toBeGreaterThanOrEqual(44);
            expect(
                rect.y + rect.height <= 70 ||
                    (rect.y >= viewport.height * .6 && rect.y + rect.height <= viewport.height - 135),
                name + ' at ' + viewport.width
            ).toBe(true);
            await action.click({ trial: true });
        }
        await button(page, 'Edit world').click({ trial: true });
        await button(page, 'Camera').click({ trial: true });
    }
    await picture(page, 'shore-landscape');
});

for (const quality of ['Low', 'High']) {
    test('keep the island shore playable with terrain shadows set by ' + quality, async ({ page }) => {
        const errors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error' && /shader|WebGL/i.test(message.text())) {
                errors.push(message.text());
            }
        });
        await page.goto('/#studio');
        await openEditorSettings(page);
        await page.getByLabel('Graphics quality').selectOption(quality);
        await button(page, 'Close').click();
        for (
            const name of [
                'Ideas',
                'Use starter',
                'Make 3D',
                'Play in world',
                'Swim',
                'Choose world',
                'Archipelago',
                'Release fish'
            ]
        ) {
            await button(page, name).click();
        }
        await expect(button(page, 'Follow fish')).toBeVisible();
        await picture(page, 'shore-' + quality);
        await button(page, 'Follow fish').click();
        await expect(button(page, 'Return to shore')).toBeVisible();
        expect(errors).toEqual([]);
    });
}
