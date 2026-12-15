import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function startFjordfall(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Fjordfall').click();
    await button(page, 'Hide residents').waitFor();
}

async function approachPip(page: Page, touch: boolean) {
    const prompt = button(page, 'How did you do that?');
    await expect(prompt).toHaveCount(0);
    await picture(page, 'pip-arrival');
    if (touch) {
        const stick = button(page, 'Movement stick');
        const box = (await stick.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 6);
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    try {
        await expect(prompt).toBeInViewport({ ratio: 1, timeout: 6000 });
    }
    finally {
        if (touch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
    }
    await picture(page, 'pip-close');
    if (touch) {
        await prompt.tap();
    }
    else {
        await prompt.press('Enter');
    }
    await expect(page.getByRole('dialog', { name: 'Meet Pip' })).toBeVisible();
}

async function drawPixel(page: Page) {
    await startFjordfall(page);
    await button(page, 'Edit world').click();
    const draw = page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true });
    await draw.click();
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #455366').click();
    await page.getByLabel('Drawing canvas').click();
    return draw;
}

test('keep Pip’s shy eyes on a new drawing, then place and hide separately', async ({ page, hasTouch }) => {
    await startFjordfall(page);
    await approachPip(page, hasTouch);
    await button(page, 'Draw something new').click();
    const drawing = page.getByLabel('New drawing blocks');
    if (hasTouch) {
        await drawing.tap();
        const box = (await drawing.boundingBox())!;
        await drawing.tap({ position: { x: box.width / 2 + 12, y: box.height / 2 } });
    }
    else {
        await drawing.press('Enter');
        await drawing.press('ArrowRight');
        await drawing.press('Enter');
    }
    await button(page, 'Try the eyes').click();
    await expect(button(page, 'Shy')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Pair')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Keep face').click();
    await expect(page.getByText('Saved in My creations')).toBeVisible();
    await button(page, 'Place in this world').click();
    await picture(page, 'pip-placement');
    await button(page, 'Place').click();
    await button(page, 'Resume play').click();
    await button(page, 'Hide residents').click();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { file, world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const creation = world.objects[0];
    expect(creation.faceDesign).toMatchObject({ style: 'Pair', personality: 'Shy' });
    expect(creation.sketch.grid.filter(Boolean)).toHaveLength(2);
    await page.getByLabel('Import world').setInputFiles(file);
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(page.getByRole('button', { name: /residents/ })).toHaveCount(0);
    await button(page, 'Edit world').click();
    const imported = (await worldFile(page)).world;
    expect(imported.id).not.toBe(world.id);
    expect(imported.objects).toMatchObject([{ sketch: creation.sketch, faceDesign: creation.faceDesign }]);
});

test('cancel on my drawing, then save a private draft without placing it', async ({ page, hasTouch }) => {
    await drawPixel(page);
    const original = (await worldFile(page)).world.sketch;
    expect(original.grid.some(Boolean)).toBe(true);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await approachPip(page, hasTouch);
    await button(page, 'Try on my drawing').click();
    await button(page, 'Berry').click();
    await button(page, 'Cancel').click();
    await button(page, 'How did you do that?').click();
    await button(page, 'Try on my drawing').click();
    await expect(button(page, 'Berry')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Keep face').click();
    await button(page, 'Back to Pip').click();
    await button(page, 'Edit world').click();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toEqual([]);
    expect(world.sketch).toEqual(original);
    await page.getByText('My library', { exact: true }).click();
    await expect(button(page, 'Place draft copy')).toBeVisible();
});

test.describe('without downloaded art', () => {
    test.use({ serviceWorkers: 'block' });
    test('cancel a private sketch and show Pip again without the kettle model', async ({ page, hasTouch }) => {
        let blocked = 0;
        await page.route('**/assets/pip-kettle.*.glb', async (route) => {
            await route.abort();
            blocked++;
        });
        await startFjordfall(page);
        await approachPip(page, hasTouch);
        expect(blocked).toBeGreaterThan(0);
        await button(page, 'Draw something new').click();
        await page.getByLabel('New drawing blocks').click();
        await button(page, 'Try the eyes').click();
        await button(page, 'Cancel').click();
        const prompt = button(page, 'How did you do that?');
        await expect(prompt).toBeVisible();
        await button(page, 'Hide residents').click();
        await expect(prompt).toHaveCount(0);
        await button(page, 'Show residents').click();
        await expect(prompt).toBeVisible();
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toEqual([]);
        expect(world.sketch.grid.some(Boolean)).toBe(false);
    });
});

test('tap Pip in Play without opening the visit on a camera drag', async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'Touching the kettle on a phone');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await startFjordfall(page);
    const visit = page.getByRole('dialog', { name: 'Meet Pip' });
    const prompt = button(page, 'How did you do that?');
    await page.getByLabel('Play speed').selectOption('0.25');
    await page.keyboard.down('w');
    await prompt.waitFor();
    await page.keyboard.up('w');
    await picture(page, 'pip-before-tap');
    await page.mouse.move(340, 385);
    await page.mouse.down();
    await page.mouse.move(285, 385);
    await page.mouse.move(340, 385);
    await page.mouse.up();
    await expect(visit).toHaveCount(0);
    await page.touchscreen.tap(120, 385);
    await expect(visit).toHaveCount(0);
    await page.touchscreen.tap(340, 385);
    await expect(visit).toBeVisible();
    await button(page, 'Cancel').tap();
    await page.getByLabel('Play speed').selectOption('1');
    await page.mouse.move(340, 385);
    await page.mouse.down();
    await page.mouse.move(100, 385, { steps: 6 });
    await page.mouse.up();
    // Allow the camera to consume the drag before tapping the old screen position.
    await page.evaluate(() =>
        new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        })
    );
    await picture(page, 'pip-turned');
    await page.touchscreen.tap(340, 385);
    await expect(visit).toHaveCount(0);
    await button(page, 'Hide residents').tap();
    await expect(prompt).toHaveCount(0);
    await page.touchscreen.tap(340, 385);
    await expect(visit).toHaveCount(0);
});

test('Pip keeps a draft without replacing a pending Build placement', async ({ page, hasTouch }) => {
    const draw = await drawPixel(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(button(page, 'Place')).toBeVisible();
    await draw.click();
    await button(page, 'Enter world').click();
    await approachPip(page, hasTouch);
    await button(page, 'Draw something new').click();
    await page.getByLabel('New drawing blocks').click();
    await button(page, 'Try the eyes').click();
    await button(page, 'Keep face').click();
    await button(page, 'Place in this world').click();
    await expect(page.getByRole('dialog', { name: 'Meet Pip' }).getByRole('alert')).toContainText(/cancel.*Build/);
    await button(page, 'Back to Pip').click();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Place draft copy').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ faceDesign: { personality: 'Shy' } }]);
});

test('Pip uses the current drawing when the 3D draft is older', async ({ page, hasTouch }) => {
    const draw = await drawPixel(page);
    await button(page, 'Make 3D').click();
    await draw.click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: box.width / 2 + 20, y: box.height / 2 } });
    const original = (await worldFile(page)).world.sketch;
    expect(original.grid.filter(Boolean)).toHaveLength(2);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await approachPip(page, hasTouch);
    await button(page, 'Try on my drawing').click();
    await button(page, 'Keep face').click();
    await button(page, 'Place in this world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.sketch).toEqual(original);
    expect(world.objects[0].sketch.grid).toEqual(original.grid);
    await button(page, 'Close').click();
    await button(page, 'Resume play').click();
    await button(page, 'How did you do that?').click();
    await button(page, 'Try on my 3D draft').click();
    await button(page, 'Keep face').click();
    await expect(page.getByText('Saved in My creations')).toBeVisible();
});

async function tryOnPlacedCreation(page: Page, hasTouch: boolean) {
    for (
        const name of [
            'Bring to life',
            'Launch as…',
            'Building',
            'Fjordfall · 0 objects',
            'Move left',
            'Move left',
            'Move left',
            'Place and build'
        ]
    ) {
        await button(page, name).click();
    }
    const [original] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await approachPip(page, hasTouch);
    await page.getByText('Try on a creation').click();
    await button(page, original.name).click();
    return original;
}

test('Pip shows the full face replacement warning before keeping a copy', async ({ page, hasTouch }) => {
    await drawPixel(page);
    for (const name of ['Make 3D', 'Bring to life', 'Face', 'Keep face']) {
        await button(page, name).click();
    }
    const original = await tryOnPlacedCreation(page, hasTouch);
    expect(original.faceDesign?.personality).toBe('Curious');
    await expect(button(page, 'Shy')).toHaveAttribute('aria-pressed', 'true');
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'pip-replacement-' + width);
        await expect(button(page, 'Keep face')).toBeInViewport({ ratio: 1 });
        await expect.soft(page.getByText(/replace.*face.*copy only/i)).toBeInViewport({ ratio: 1 });
    }
    await expect(button(page, 'Keep face')).toHaveAccessibleDescription(/replace.*face.*copy only/i);
    await button(page, 'Cancel').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toEqual([original]);
});

test('Pip keeps side paint and finish on a copy of a placed creation', async ({ page, hasTouch }) => {
    await drawPixel(page);
    for (const name of ['Make 3D', 'Edit six views', 'Expand Front', 'Face']) {
        await button(page, name).click();
    }
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    const front = views.getByLabel('Front blocks', { exact: true });
    await views.getByRole('button', { name: 'Colour #56e5b4', exact: true }).click();
    await front.click();
    await button(page, 'Finish').click();
    await front.click();
    for (const name of ['Lights', 'Back to views', 'Done']) {
        await button(page, name).click();
    }
    const original = await tryOnPlacedCreation(page, hasTouch);
    await expect(page.getByText(/replace.*face.*copy only/i)).toHaveCount(0);
    expect(Object.values(original.sketch.faceInks ?? {})).toEqual([8]);
    expect(Object.values(original.sketch.faceFinishes ?? {})).toMatchObject([{ effect: 'Lights' }]);
    await button(page, 'Keep face').click();
    await expect(page.getByText('Saved in My creations')).toBeVisible();
    await button(page, 'Place in this world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    expect(world.objects[0]).toEqual(original);
    expect(world.objects[1].sketch).toEqual(original.sketch);
    expect(world.objects[1].faceDesign?.personality).toBe('Shy');
});

test('Pip’s sketch controls fit narrow phones and stay usable after rotation', async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'Phone sketch layout');
    await page.setViewportSize({ width: 320, height: 568 });
    await startFjordfall(page);
    await approachPip(page, hasTouch);
    await button(page, 'Draw something new').tap();
    const visit = page.getByRole('dialog', { name: 'Meet Pip' });
    const drawing = visit.getByLabel('New drawing blocks');
    await expect(drawing).toBeVisible();
    const viewports = [
        [320, 480],
        [480, 320],
        [360, 500],
        [500, 360],
        [568, 320],
        [360, 740],
        [375, 667],
        [320, 568]
    ];
    for (const [width, height] of viewports) {
        await page.setViewportSize({ width, height });
        await picture(page, 'pip-sketch-' + width + 'x' + height);
        expect(await visit.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
        await expect(drawing).toBeInViewport({ ratio: .99 });
        for (const control of await visit.getByRole('button').all()) {
            await expect(control).toBeInViewport({ ratio: 1 });
            const box = (await control.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
    }

    const navy = button(page, 'Navy');
    const swatch = await navy.screenshot({ scale: 'css' });
    expect(await page.evaluate(readSwatchBrightnessRange, swatch.toString('base64'))).toBeGreaterThanOrEqual(80);
    await navy.tap();
    await expect(navy).toHaveAttribute('aria-pressed', 'true');
    await drawing.tap();
    await button(page, 'Try the eyes').tap();
    await expect(button(page, 'Shy')).toHaveAttribute('aria-pressed', 'true');
});

async function readSwatchBrightnessRange(bytes: string) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + bytes;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const painter = canvas.getContext('2d')!;
    painter.drawImage(image, 0, 0);
    // Sample across the swatch, excluding the button's outer border.
    const pixels = painter.getImageData(4, image.height / 2, image.width - 8, 1).data;
    const brightness = [];
    for (let i = 0; i < pixels.length; i += 4) {
        brightness.push((pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3);
    }
    return Math.max(...brightness) - Math.min(...brightness);
}
