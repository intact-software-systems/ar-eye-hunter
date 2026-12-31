import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

async function openFace(page: Page) {
    await button(page, 'Play in world').click();
    const workshop = page.getByRole('dialog', { name: 'Play in world' });
    const face = workshop.getByRole('button', { name: 'Face', exact: true });
    await expect(face).toBeInViewport();
    await face.click();
    const preview = page.getByLabel('Face preview');
    await expect(preview).toBeInViewport();
    await expect(button(page, 'Keep face')).toBeInViewport({ ratio: 1 });
    return preview;
}

test.describe('single block without downloaded eyes', () => {
    test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

    test.beforeEach(async ({ page }) => {
        await page.route('**/assets/pebble-eye.*.glb', (route) => route.abort());
        await page.goto('/#studio');
        await button(page, 'Draw mine').click();
        await button(page, 'Colour #455366').click();
        await page.getByLabel('Drawing canvas').click();
        await button(page, 'Make 3D').click();
        await button(page, 'Shape').click();
        await page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
    });

    test('reduced motion describes the still preview without offering playback', async ({ page }) => {
        await openFace(page);
        await expect(button(page, 'Resume preview')).toBeHidden();
        await expect(page.getByText('Still preview')).toBeVisible();
    });

    test('fallback eyes show a change from Aqua to Berry', async ({ page }) => {
        const preview = await openFace(page);
        await button(page, 'Aqua').click();
        const aqua = await preview.screenshot();
        await button(page, 'Berry').click();
        await expect.poll(async () => (await preview.screenshot()).equals(aqua)).toBe(false);
    });

    test('only the mounted side shows the marker on a shared block', async ({ page }) => {
        await openFace(page);
        await button(page, 'Pick spot').click();
        const angle = page.getByLabel('Pick a spot');
        const picker = page.getByLabel('Face position blocks');
        await expect(angle).toHaveValue('Back');
        const mounted = await picker.screenshot();
        await angle.selectOption('Bottom');
        expect((await picker.screenshot()).equals(mounted)).toBe(false);
        await expect(page.getByText(/Back face.*Turn the view/)).toBeVisible();
        await angle.selectOption('Back');
        await expect(page.getByText(/Back face.*Column 1, row 1/)).toBeVisible();
    });
});

test('keep a removable lid on one painted block with still expressions', async ({ page, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #455366').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    const preview = await openFace(page);
    await button(page, 'Pick spot').click();
    const picker = page.getByLabel('Face position blocks');
    if (hasTouch) {
        await picker.tap();
    }
    else {
        await picker.press('Enter');
    }
    await button(page, 'Eye').click();
    await button(page, 'Curious').click();
    await picture(page, 'one-curious');
    const curious = await preview.screenshot();
    expect((await preview.screenshot()).equals(curious)).toBe(true);
    await button(page, 'Shy').click();
    await expect.poll(async () => (await preview.screenshot()).equals(curious)).toBe(false);
    await picture(page, 'one-shy');
    await button(page, 'Lid').click();
    await picture(page, 'painted-lid');
    await button(page, 'Keep face').click();
    await openFace(page);
    await expect(button(page, 'Lid')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Remove face').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.faceDesign).toBeUndefined();
    expect(item.sketch.grid).toEqual(original.grid);
    expect(item.sketch.palette).toEqual(original.palette);
    expect(item.sketch.depth).toBe(1);
});

test('keep a face as one edit and carry a flying, bobbing boot offline and to a fresh browser', async ({ page, context, browser, baseURL }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    for (const motion of ['Bob', 'Fly']) {
        await button(page, 'Play in world').click();
        await page.getByRole('dialog').getByRole('button', { name: motion, exact: true }).click();
        await button(page, motion === 'Fly' ? 'Save design' : 'Keep Bob').click();
    }

    const preview = await openFace(page);
    await button(page, 'Pair').click();
    await button(page, 'Shy').click();
    await button(page, 'Flip').click();
    await button(page, 'Berry').click();
    await button(page, 'Pause preview').click();
    await picture(page, 'winged-pair');
    const still = await preview.screenshot();
    expect((await preview.screenshot()).equals(still)).toBe(true);
    await button(page, 'Resume preview').click();
    await expect.poll(async () => (await preview.screenshot()).equals(still)).toBe(false);
    await button(page, 'Keep face').click();

    await openFace(page);
    await button(page, 'Curious').click();
    await button(page, 'Eye').click();
    await button(page, 'Cancel').click();
    await button(page, 'Undo').click();
    await openFace(page);
    await expect(button(page, 'Remove face')).toHaveCount(0);
    await button(page, 'Cancel').click();
    await button(page, 'Redo').click();
    await openFace(page);
    for (const selected of ['Pair', 'Shy', 'Flip', 'Berry']) {
        await expect(button(page, selected)).toHaveAttribute('aria-pressed', 'true');
    }
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world, file } = await worldFile(page);
    const boot = world.objects[0];
    expect(boot.faceDesign).toMatchObject({ style: 'Pair', personality: 'Shy', flip: true, tint: 0xff3399 });
    expect(boot.sketch.grid).toEqual(original.grid);
    expect(boot.sketch.palette).toEqual(original.palette);
    expect(boot.abilities?.enabled).toContain('Fly');
    expect(boot.travelDesign?.wings).toBeDefined();
    expect(boot.parts).toMatchObject([{ whole: true, ability: 'Automatic', clip: { name: 'Bob' } }]);

    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    const eye = page.waitForResponse('**/assets/pebble-eye.*.glb');
    await page.reload();
    expect((await (await eye).body()).toString('ascii', 0, 4)).toBe('glTF');
    await expect(button(page, 'Creation 1')).toBeVisible();
    await picture(page, 'offline-boot');
    expect((await worldFile(page)).world.objects[0]).toEqual(boot);

    const other = await browser.newPage({ baseURL, viewport: page.viewportSize() });
    try {
        await other.goto('/#studio');
        await button(other, 'Worlds').click();
        await other.getByLabel('Import world').setInputFiles(file);
        await expect(button(other, 'Creation 1')).toBeVisible();
        await picture(other, 'imported-boot');
        expect((await worldFile(other)).world.objects[0]).toMatchObject({
            faceDesign: boot.faceDesign,
            sketch: boot.sketch,
            parts: boot.parts,
            abilities: boot.abilities,
            travelDesign: boot.travelDesign
        });
    }
    finally {
        await other.close();
    }
});

test('relocate the eye when a stroke loses its support', async ({ page, hasTouch }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + cell / 2;
    const y = box.y + box.height / 2 + cell / 2;
    const reach = cell * 5;
    await page.mouse.move(x - reach, y - reach);
    await page.mouse.down();
    await page.mouse.move(x + reach, y - reach, { steps: 5 });
    await page.mouse.move(x - reach, y + reach, { steps: 5 });
    await page.mouse.move(x + reach, y + reach, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Make 3D').click();
    await openFace(page);
    await button(page, 'Eye').click();
    await button(page, 'Curious').click();
    await button(page, 'Pick spot').click();
    const picker = page.getByLabel('Face position blocks');
    await picker.press('Enter');
    await picture(page, 'open-stroke');
    await button(page, 'Keep face').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    await views.getByRole('button', { name: 'Remove', exact: true }).click();
    await views.getByLabel('Back blocks').press('Enter');
    const review = page.getByRole('dialog', { name: 'Review changes' });
    const update = review.getByRole('button', { name: 'Update creation' });
    await expect(update).toBeDisabled();
    await expect(review.getByRole('button', { name: 'Remove face' })).toBeVisible();
    const replacement = review.getByLabel('Face position blocks');
    if (hasTouch) {
        const bounds = (await replacement.boundingBox())!;
        await replacement.tap({ position: { x: bounds.width / 2, y: bounds.height / 2 } });
    }
    else {
        await replacement.press('ArrowRight');
        await replacement.press('Enter');
    }
    await update.click();
    await views.getByRole('button', { name: 'Done' }).click();
    await openFace(page);
    await expect(button(page, 'Remove face')).toBeVisible();
    await picture(page, 'repaired-stroke');
});

test('keep the face without scrolling in landscape', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await openFace(page);
    await picture(page, 'face-landscape');
});

test('apply an expression to a placed creation without changing its drawing', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world.objects[0];
    await button(page, 'Close').click();

    await button(page, 'Edit creation').click();
    await button(page, 'Parts').click();
    await button(page, 'Expression').click();
    await button(page, 'Pair').click();
    await button(page, 'Shy').click();
    await button(page, 'Keep face').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();

    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].id).toBe(original.id);
    expect(world.objects[0].sketch).toEqual(original.sketch);
    expect(world.objects[0].faceDesign).toMatchObject({ style: 'Pair', personality: 'Shy' });
});

test('keep the single eye over the trout’s painted eye and leave its ink intact', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await openFace(page);
    await picture(page, 'painted-eye');
    await button(page, 'Keep face').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const trout = world.objects[0];
    const eye = trout.faceDesign!;
    expect(eye.style).toBe('Eye');
    const pixel = Math.floor(eye.face / 6) % 4096;
    expect(pixel).toBe(33 * 64 + 14);
    expect(trout.sketch.grid[pixel]).toBe(1);
});
