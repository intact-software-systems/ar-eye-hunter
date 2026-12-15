import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import {
    button,
    hasTroutAndWater,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawBoot(page: Page) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / 64;
    function point([x, y]: number[]) {
        return [rect.x + rect.width / 2 + (x - 31.5) * scale, rect.y + rect.height / 2 + (y - 31.5) * scale] as const;
    }
    async function stroke(path: number[][]) {
        await page.mouse.move(...point(path[0]));
        await page.mouse.down();
        for (const pixel of path.slice(1)) {
            await page.mouse.move(...point(pixel), { steps: 4 });
        }
        await page.mouse.up();
    }

    await button(page, 'Colour #ffad3c').click();
    await stroke([[17, 17], [32, 17], [31, 33], [34, 36], [44, 36], [48, 39], [49, 45], [15, 45], [17, 17]]);
    await button(page, 'Fill').click();
    await page.mouse.click(...point([21, 24]));
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Brush').click();
    await stroke([[26, 25], [26, 26]]);
    await button(page, 'Colour #455366').click();
    await stroke([[16, 45], [48, 45]]);
}

test('preview a painted boot and confirm a smaller swimmer without shrinking the original', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (const name of ['Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    const preview = page.getByLabel('Swimming preview');
    await expect(preview).toBeVisible();
    await button(page, 'Pause preview').click();
    await expect.poll(async () => page.evaluate(hasTroutAndWater, (await preview.screenshot()).toString('base64')))
        .toBe(true);
    await expect(page.getByText('Swimming copy · 75%')).toBeVisible();
    await picture(page, 'swimming-boot');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Turn fish').click();
    await button(page, 'Back').click();
    await button(page, 'Sky Islands').click();
    await expect(button(page, 'Release fish')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Archipelago').click();
    await expect(page.getByLabel('Release position')).toContainText('90°');
    await button(page, 'Undo placement').click();
    await expect(button(page, 'Place at 75%')).toBeEnabled();
    await picture(page, 'release-boot');
    await button(page, 'Release at 75%').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await picture(page, 'boot-shore');
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toMatchObject([{ scale: .75, turns: 0, swim: { mode: 'Free swim' } }]);
    await button(page, 'Fjordfall · 0 objects · 2').click();
    await button(page, 'Create').click();
    await button(page, 'Place in world').click();
    await expect(page.getByLabel('Creation size')).toHaveValue('1');
    await button(page, 'Cancel').click();
    const original = await worldFile(page);
    expect(original.world.objects).toEqual([]);
    expect(original.world.sketch).toEqual(world.objects[0].sketch);
});

test('a full canvas swims in the pond while a shallow destination stays blocked', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Fill').click();
    await page.getByLabel('Drawing canvas').click();
    for (const name of ['Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Swimming preview')).toBeVisible();
    await expect(page.getByText('Swimming copy · 50%')).toBeVisible();
    await picture(page, 'full-canvas');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(/another world/i);
    await expect(page.getByRole('button', { name: /^Release/ })).toHaveCount(0);
    await button(page, 'Back').click();
    await button(page, 'Sky Islands').click();
    await button(page, 'Place at 50%').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Sky Islands');
    expect(world.objects).toMatchObject([{ scale: .5 }]);
});

async function expectBerryFin(page: Page, appearance: 'striped' | 'marker' = 'striped') {
    const preview = page.getByLabel('Swimming preview');
    await expect.poll(async () =>
        page.evaluate(async (bytes) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + bytes;
            await image.decode();
            const canvas = document.createElement('canvas');
            const width = canvas.width = image.width, height = canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, width, height).data;
            // The fallback diamond has the same tint. Look for a dark stripe between two bright panels.
            let visible = false;
            for (let y = 0; y < height; y++) {
                let bright = 0;
                let stripe = Infinity;
                for (let x = 0; x < width; x++) {
                    const i = (y * width + x) * 4;
                    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
                    if (r <= g + 45 || b <= g + 21 || r <= b + 16) {
                        bright = 0;
                        stripe = Infinity;
                        continue;
                    }
                    visible = true;
                    if (r >= stripe + 30) {
                        return 'striped';
                    }
                    if (r <= bright - 30) {
                        stripe = Math.min(stripe, r);
                    }
                    bright = Math.max(bright, r);
                }
            }
            return visible ? 'marker' : 'absent';
        }, (await preview.screenshot()).toString('base64'))
    ).toBe(appearance);
}

async function attachBootFin(page: Page, touch: boolean) {
    await button(page, 'Add fin').click();
    const blocks = page.getByLabel('Fin position blocks');
    const { width, height } = (await blocks.boundingBox())!;
    const step = Math.min(width / 37, height / 32);
    const position = { x: width / 2 - 13 * step, y: height / 2 + 10.5 * step };
    if (touch) {
        await blocks.tap({ position });
    }
    else {
        await blocks.click({ position });
    }
    await expect(page.getByText(/Left edge/)).toBeVisible();
    await expect(button(page, 'Right')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Flat').click();
    await button(page, 'Berry').click();
    await button(page, 'Left').click();
    await expect(button(page, 'Flat')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Right').click();
    await button(page, 'Upright').click();
}

test('first swim keeps a painted boot, its heel fin and direction offline and on another device', async ({ page, browser, context, baseURL, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    for (const name of ['Bring to life', 'Swim', 'Pause preview']) {
        await button(page, name).click();
    }
    await picture(page, 'before-fin');
    await attachBootFin(page, hasTouch);
    await expectBerryFin(page);
    await picture(page, 'painted-fin');
    for (const name of ['Keep', 'Choose world', 'Archipelago', 'Release at 75%', 'Follow fish']) {
        await button(page, name).click();
    }
    await picture(page, 'heel-follow');
    await button(page, 'Edit world').click();
    const { world, file } = await worldFile(page);
    const swimmer = world.objects[0];
    expect(swimmer.sketch.grid).toEqual(original.grid);
    expect(swimmer.swimDesign).toEqual({
        version: 1,
        heading: 'Right',
        fin: { asset: 'striped-fin', revision: '1', face: (4096 * 5 + 42 * 64 + 15) * 6, flip: false, tint: 0xff3399 }
    });
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    const offline = await worldFile(page);
    expect(offline.world.objects[0]).toEqual(swimmer);
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Edit a copy').click();
    for (const name of ['Bring to life', 'Swim', 'Edit fin']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'true');
    await expectBerryFin(page);
    await picture(page, 'offline-heel');
    const viewport = page.viewportSize()!;
    await page.close();
    const other = await browser.newPage({ baseURL, viewport });
    await other.goto('/#studio');
    await button(other, 'Worlds').click();
    await other.getByLabel('Import world').setInputFiles(file);
    await expect(button(other, 'Creation 1')).toBeVisible();
    const imported = await worldFile(other);
    expect(imported.world.objects[0]).toMatchObject({
        swimDesign: swimmer.swimDesign,
        sketch: swimmer.sketch,
        swim: swimmer.swim
    });
    for (const name of ['Close', 'Creation 1', 'Edit creation', 'Edit fin']) {
        await button(other, name).click();
    }
    await expectBerryFin(other);
    for (const name of ['Remove fin', 'Keep', 'Apply changes']) {
        await button(other, name).click();
    }
    await expect(button(other, 'Saved')).toBeVisible();
    const removed = (await worldFile(other)).world.objects[0];
    expect(removed.swimDesign).toEqual({ version: 1, heading: 'Right' });
    expect(removed.sketch).toEqual(swimmer.sketch);
    await other.close();
});

test('a paused swimmer keeps suggested parts, with the fin hinged on the original drawing', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim', 'Try suggested parts']) {
        await button(page, name).click();
    }
    await page.getByLabel('Flip copy').check();
    await expect(button(page, 'Add fin')).toBeDisabled();
    await page.getByLabel('Flip copy').uncheck();
    await button(page, 'Add fin').click();
    const blocks = page.getByLabel('Fin position blocks');
    expect((await page.getByLabel('Pick a spot').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await blocks.press('ArrowRight');
    await blocks.press('Enter');
    await button(page, 'Left').click();
    await button(page, 'Flat').click();
    await button(page, 'Keep').click();
    await expect(button(page, 'Resume preview')).toBeVisible();
    await expect(page.getByLabel('Round edges')).toBeDisabled();
    await expect(page.getByLabel('Flip copy')).toBeDisabled();
    for (const name of ['Choose world', 'Archipelago', 'Place and build']) {
        await button(page, name).click();
    }
    const fish = (await worldFile(page)).world.objects[0];
    expect(fish.parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin', 'Eye']);
    expect(fish.swimDesign).toMatchObject({ heading: 'Left', fin: { flip: true } });
});

test('fin changes cancel without saving and undo together on a compact screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim', 'Add fin']) {
        await button(page, name).click();
    }
    const blocks = page.getByLabel('Fin position blocks');
    await blocks.press('Enter');
    await button(page, 'Back').click();
    await button(page, 'Add fin').click();
    await blocks.press('Enter');
    await button(page, 'Berry').click();
    await button(page, 'Flat').click();
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByLabel('Swimming preview')).toBeInViewport({ ratio: .95 });
    await picture(page, 'compact-fin');
    for (const name of ['Keep', 'Cancel', 'Undo', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Add fin')).toBeEnabled();
    for (const name of ['Cancel', 'Redo', 'Bring to life', 'Swim', 'Edit fin']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Flat')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Remove fin').click();
    await page.keyboard.press('Escape');
    for (const name of ['Bring to life', 'Swim', 'Edit fin', 'Remove fin', 'Cancel', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Edit fin')).toBeEnabled();
});

test('editing a marker on a camera drawing keeps the unfamiliar revision', async ({ page }) => {
    const base = createWorld('fin');
    const sketch = { ...base.sketch, grid: base.sketch.grid.map((_, i) => i === 0 || i === 64 || i === 65 ? 1 : 0) };
    const fin = { asset: 'striped-fin', revision: 'future', face: 0, tint: 0x133355, flip: false };
    const camera = { block: 65, yaw: 0, pitch: 0 };
    const drawing = {
        ...createObject(base, 'fish', { x: 0, z: 6 }),
        camera,
        sketch,
        swimDesign: { version: 1, heading: 'Left', fin }
    };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'camera.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...base, objects: [drawing] }))
    });
    for (const name of ['Creation 1', 'Edit creation', 'Edit fin']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Fin unavailable/)).toBeVisible();
    await button(page, 'Right').click();
    await button(page, 'Berry').click();
    await expectBerryFin(page, 'marker');
    for (const name of ['Keep', 'Apply changes']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const saved = (await worldFile(page)).world.objects[0];
    expect(saved.swimDesign).toEqual({ version: 1, heading: 'Right', fin: { ...fin, tint: 0xff3399 } });
    expect(saved.camera).toEqual(camera);
    expect(saved.sketch).toEqual(sketch);
});
