import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { measureCoat, saveVioletFox } from './explorer-controls.ts';
import {
    button,
    drawBoot,
    picture,
    place,
    worldFile
} from './studio-controls.ts';
import { chooseWorldFile, openEditorSettings } from './worlds-controls.ts';

async function choose(page: Page, ...names: string[]) {
    for (const name of names) {
        await button(page, name).click();
    }
}

test('pilot a winged boot as my fox and keep its colours offline and on another device', async ({ page, browser, context, baseURL }) => {
    await saveVioletFox(page);
    await choose(page, 'Start drawing', 'Draw mine');
    await drawBoot(page);
    await choose(page, 'Make 3D');
    const original = (await worldFile(page)).world.sketch;
    await choose(page, 'Close', 'Bring to life', 'Fly', 'Berry');
    await picture(page, 'winged-boot');
    await choose(page, 'Keep for later', 'Bring to life', 'Drive', 'Aqua');
    await picture(page, 'road-boot');
    await choose(page, 'Choose world', 'Fjordfall · 0 objects', 'Start driving');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    const coat = async () => (await measureCoat(page, 'Pilot')).violet;
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await expect.poll(coat, { timeout: 2500 }).toBeGreaterThan(3);
    await picture(page, 'on-road');
    await page.keyboard.press('r', { delay: 900 });
    await page.keyboard.up('w');
    await expect(button(page, 'Land')).toBeVisible();
    await expect.poll(coat).toBeGreaterThan(3);
    await picture(page, 'airborne');
    await choose(page, 'Camera');
    await expect.poll(coat).toBe(0);
    await picture(page, 'pilot-view');
    await choose(page, 'Exit Creation 1');
    await expect(page.getByText('Land before getting out.', { exact: true })).toBeVisible();
    await choose(page, 'Edit world');
    const { world, file } = await worldFile(page);
    const model = world.objects[0];
    expect(model.sketch.grid).toEqual(original.grid);
    expect(model.abilities?.enabled).toEqual(expect.arrayContaining(['Drive', 'Fly']));
    expect(model.travelDesign).toEqual({
        version: 1,
        wings: { asset: 'feather-wing', revision: '1', tint: 0xff3399 },
        wheels: { asset: 'spoke-wheel', revision: '1', tint: 0x41e3d1 }
    });
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    const [, wing, wheel] = await Promise.all([
        page.reload(),
        page.waitForResponse('**/assets/feather-wing.*.glb'),
        page.waitForResponse('**/assets/spoke-wheel.*.glb')
    ]);
    for (const part of [wing, wheel]) {
        expect((await part.body()).toString('ascii', 0, 4)).toBe('glTF');
    }
    expect((await worldFile(page)).world.objects[0]).toEqual(model);
    const viewport = page.viewportSize()!;
    await page.close();
    const other = await browser.newPage({ baseURL, viewport });
    await other.goto('/#studio');
    await choose(other, 'Worlds');
    await (await chooseWorldFile(other)).setFiles(file);
    await expect(button(other, 'Creation 1')).toBeVisible();
    const imported = (await worldFile(other)).world.objects[0];
    expect(imported).toMatchObject({
        sketch: model.sketch,
        abilities: model.abilities,
        travelDesign: model.travelDesign
    });
    await choose(other, 'Close', 'Creation 1', 'Drive', 'Remove wheels', 'Keep ability');
    await expect(button(other, 'Saved')).toBeVisible();
    const edited = (await worldFile(other)).world.objects[0];
    expect(edited.travelDesign).toEqual({ version: 1, wings: model.travelDesign?.wings });
    expect(edited.abilities).toEqual(model.abilities);
    expect(edited.sketch).toEqual(model.sketch);
    await other.close();
});

for (
    const { mode, ability, motion, outcome } of [
        { mode: 'Create', ability: 'Drive', motion: /drive.*ascend/i, outcome: 'drove' },
        { mode: 'Build', ability: 'Drive', motion: /drive.*ascend/i, outcome: 'drove' },
        { mode: 'Create', ability: 'Float', motion: /fly.*ascend/i, outcome: 'sailed' }
    ]
) {
    test(`a flying driver learns the on-screen control for ${ability} in ${mode}`, async ({ page, hasTouch }) => {
        await page.goto('/#studio');
        await choose(page, 'Try the trout');
        if (mode === 'Build') {
            await place(page);
        }
        else {
            await choose(page, 'Make 3D', 'Actions', 'Abilities');
        }
        await choose(page, 'Fly', 'Keep ability', ability, 'Try ' + ability);
        const note = page.getByRole('note', { name: 'How to try ' + ability });
        await expect(note).toContainText('Forward');
        if (hasTouch) {
            await expect(button(page, 'Forward')).toBeVisible();
            await expect(button(page, 'Ascend')).toBeVisible();
        }
        else {
            await expect(page.getByRole('note', { name: 'Movement controls' })).toContainText(motion);
        }
        await page.keyboard.down('w');
        await expect(page.getByRole('status', { name: 'Ability worked' })).toContainText(outcome);
        await page.keyboard.up('w');
    });
}

test('keep wheels in one edit, undo and redo on a small screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await choose(page, 'Try the trout', 'Make 3D', 'Bring to life', 'Drive');
    await expect(button(page, 'Resume preview')).toBeVisible();
    await expect(page.getByLabel('Drive preview')).toBeInViewport({ ratio: .95 });
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await choose(page, 'Berry');
    await picture(page, 'compact-wheels');
    await choose(page, 'Keep for later', 'Undo', 'Bring to life', 'Drive');
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'false');
    await choose(page, 'Cancel', 'Redo', 'Bring to life', 'Drive');
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'true');
    await choose(page, 'Remove wheels');
    await page.keyboard.press('Escape');
    await choose(page, 'Bring to life', 'Drive');
    await expect(button(page, 'Remove wheels')).toBeVisible();
});

test.describe('missing art', () => {
    test.use({ serviceWorkers: 'block' });

    test('a one-pixel drawing can still fly without its wing file', async ({ page }) => {
        const wing = '**/assets/feather-wing.*.glb';
        await page.route(wing, (route) => route.abort());
        await page.goto('/#studio');
        await choose(page, 'Draw mine');
        await page.getByLabel('Drawing canvas').click();
        const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('feather-wing.'));
        await choose(page, 'Make 3D', 'Bring to life', 'Fly');
        await failed;
        await picture(page, 'marker-wings');
        await choose(page, 'Choose world', 'Fjordfall · 0 objects', 'Take flight');
        await expect(button(page, 'Exit Creation 1')).toBeVisible();
        await page.keyboard.down('w');
        await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
        await page.keyboard.up('w');
    });
});

test('compact flight controls and their help leave the winged drawing clear', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await openEditorSettings(page);

    await page.getByLabel('Left-handed play').check();
    await page.getByLabel('Stick size').selectOption('132');
    await page.getByLabel('Action size').selectOption('56');
    await expect(page.getByText('Touch controls saved on this device.')).toBeVisible();
    await choose(page, 'Close', 'Try the trout', 'Make 3D', 'Bring to life', 'Drive', 'Keep for later');
    await choose(page, 'Bring to life', 'Fly', 'Choose world', 'Fjordfall · 0 objects', 'Take flight');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await picture(page, 'compact-flight');

    await checkCompactControls(page, 56);
    const show = (await button(page, 'Show controls').boundingBox())!;
    const lights = (await button(page, 'Lights').boundingBox())!;
    expect.soft(show.y + show.height).toBeLessThanOrEqual((await button(page, 'Camera').boundingBox())!.y);
    expect.soft(lights.x).toBeGreaterThan(160);
    await choose(page, 'Show controls');
    const hint = page.getByRole('note', { name: 'Movement controls' });
    await expect(hint).toBeVisible();
    await picture(page, 'compact-flight-help');
    const help = (await hint.boundingBox())!;
    expect.soft(help.y + help.height).toBeLessThanOrEqual(233);
    await button(page, 'Camera').click({ trial: true });
});

test('compact boot driving leaves the sole and both wheels visible', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await choose(page, 'Draw mine');
    await drawBoot(page);
    await choose(
        page,
        'Make 3D',
        'Camera',
        'Side',
        'Set as front',
        'Done',
        'Bring to life',
        'Fly',
        'Berry',
        'Keep for later'
    );
    await choose(page, 'Bring to life', 'Drive', 'Aqua', 'Choose world', 'Fjordfall · 0 objects', 'Start driving');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await picture(page, 'compact-boot');
    await checkCompactControls(page, 44);
});

async function checkCompactControls(page: Page, target: number) {
    for (const name of ['Camera', 'Ascend', 'Descend', 'Honk', 'Lights', 'Forward', 'Brake', 'Exit Creation 1']) {
        const control = button(page, name);
        await expect(control).toBeInViewport({ ratio: 1 });
        const clipped = await control.evaluate((node) =>
            Array.from(node.children).some((label) => label.scrollWidth > label.clientWidth)
        );
        expect.soft(clipped, name).toBe(false);
        const box = (await control.boundingBox())!;
        // Wings span the centre down to y=275. The toe-first boot extends to y=374 between x=138 and 182.
        expect.soft(box.y, name).toBeGreaterThanOrEqual(275);
        if (box.x < 182 && box.x + box.width > 138) {
            expect.soft(box.y, name).toBeGreaterThanOrEqual(374);
        }
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(target);
    }
}
