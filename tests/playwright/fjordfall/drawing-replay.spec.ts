import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { loseGraphicsContext, waitForProjectionBitmap } from './rendering-checks.ts';
import { button, place, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function startDrawing(page: Page) {
    const start = new Date(2026, 11, 17, 10);
    await page.clock.install({ time: start });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await page.clock.pauseAt(new Date(start.getTime() + 60000));
}

async function readPaperArea(page: Page) {
    const workshop = page.getByLabel('Creation workshop', { exact: true });
    const bytes = await workshop.screenshot();
    return page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        // Pale page behind the trout, allowing for incidental white text and highlights.
        let paper = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > 220 && pixels[i + 1] > 215 && pixels[i + 2] > 175) {
                paper++;
            }
        }
        return paper / (image.width * image.height);
    }, bytes.toString('base64'));
}

test('the trout rises from paper offline and replay leaves the preview editable', async ({ page, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await startDrawing(page);
    await page.context().setOffline(true);
    await button(page, 'Make 3D').click();
    await page.clock.fastForward(16);
    expect(await readPaperArea(page)).toBeGreaterThan(.05);
    await page.clock.fastForward(1000);
    expect(await readPaperArea(page)).toBeLessThan(.03);

    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await button(page, 'Edit outline').click();
    await button(page, 'Round depth').click();
    const depth = page.getByRole('slider', { name: /^Depth/ });
    const limit = await depth.inputValue();
    await button(page, 'Camera').click();
    const replay = button(page, 'Replay');
    await expect(replay).toBeInViewport({ ratio: 1 });
    if (hasTouch) {
        await replay.tap();
    }
    else {
        await replay.click();
    }
    await page.clock.fastForward(16);
    expect(await readPaperArea(page)).toBeGreaterThan(.05);
    await expect(depth).toHaveValue(limit);

    await page.clock.fastForward(250);
    await button(page, 'More shapes').click();
    await button(page, 'Blocky').click();
    await expect(button(page, 'Blocky')).toHaveAttribute('aria-pressed', 'true');
    expect(await readPaperArea(page)).toBeLessThan(.03);
    await page.clock.fastForward(1000);
    await button(page, 'Undo choice').click();
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await expect(depth).toHaveValue(limit);
});

test('muted reduced-motion replay by keyboard stays still and silent', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await startDrawing(page);
    await openEditorSettings(page);
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await page.evaluate(() => {
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when) {
            document.body.dataset.sounded = 'yes';
            start.call(this, when);
        };
    });
    await button(page, 'Make 3D').press('Enter');
    await page.clock.fastForward(16);
    const workshop = page.getByLabel('Creation workshop', { exact: true });
    await waitForProjectionBitmap(workshop);
    const box = (await workshop.boundingBox())!;
    const clip = { x: box.x + box.width / 2 - 80, y: box.y + box.height / 2 - 60, width: 160, height: 120 };
    const still = await page.screenshot({ clip });
    const camera = button(page, 'Camera');
    await camera.press('Enter');
    await button(page, 'Replay').press('Space');
    await expect(camera).toBeFocused();
    // Closing Camera expands the phone canvas. ResizeObserver restores the WebGL buffer outside the virtual clock.
    await waitForProjectionBitmap(workshop);
    await page.clock.fastForward(320);
    expect((await page.screenshot({ clip })).equals(still)).toBe(true);
    await page.clock.fastForward(1000);
    expect((await page.screenshot({ clip })).equals(still)).toBe(true);
    expect(await page.evaluate(() => document.body.dataset.sounded)).toBeUndefined();
});

test('replaying a placed creation survives graphics recovery and leaves the world unchanged', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    const before = await worldFile(page);
    await button(page, 'Close').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Camera').click();
    await button(page, 'Replay').click();
    await page.getByLabel('Creation workshop', { exact: true }).evaluate(loseGraphicsContext);
    const retry = button(page, 'Retry graphics');
    await expect(retry).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await expect(retry).toBeHidden();
    await button(page, 'Camera').click();
    await button(page, 'Replay').click();
    await button(page, 'Discard edits').click();
    await button(page, 'Enter world').click();
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world.objects).toEqual(before.world.objects);
});

test('Replay, Done and the angle picker stay clear of the model on small phones', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Camera']) {
        await button(page, name).click();
    }
    const picker = page.getByLabel('Choose angle');
    const cube = page.getByRole('group', { name: 'View cube' });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    for (const [width, height] of [[320, 568], [390, 844], [568, 320], [844, 390]]) {
        await page.setViewportSize({ width, height });
        const model = (await canvas.boundingBox())!;
        for (const control of [button(page, 'Replay'), button(page, 'Done'), picker]) {
            await expect(control).toBeInViewport({ ratio: 1, timeout: 2000 });
            const box = (await control.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
            expect(box.x >= model.x + model.width || box.y >= model.y + model.height).toBe(true);
            await control.click({ trial: true });
        }
        await picker.selectOption('Back');
        await expect(cube.getByText('Drawing side', { exact: true })).toBeInViewport({ ratio: 1 });
        await picker.selectOption('Front bottom right');
        await expect(cube.getByText('Front bottom right', { exact: true }).first()).toBeInViewport({ ratio: 1 });
    }
});
