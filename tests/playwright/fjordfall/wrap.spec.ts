import {
    expect,
    test,
    type Page
} from '@playwright/test';
import sharp from 'sharp';

import { workshopFrame } from './rendering-checks.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function view(page: Page, angle: string, name: string) {
    await button(page, 'Camera').click();
    await page.getByLabel('Choose angle').selectOption(angle);
    await button(page, 'Done').click();
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText(angle);
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    return workshopFrame(canvas, name);
}

test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
});

// The fixed phone viewport puts the crest and flank across the middle 70 rows.
async function stripeRows(frame: Buffer) {
    const { data, info } = await sharp(frame).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let rows = 0;
    for (let y = Math.floor(info.height / 2) - 35; y < Math.floor(info.height / 2) + 35; y++) {
        for (let x = 156; x <= 164; x++) {
            const i = (y * info.width + x) * 3;
            if (data[i + 1] > data[i] + 30 && data[i + 2] > data[i] + 20) {
                rows++;
                break;
            }
        }
    }
    return rows;
}

test('stripe a smooth trout offline', async ({ page, browserName, hasTouch }) => {
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await page.getByRole('combobox', { name: 'Shape preset' }).selectOption('Round');
    await button(page, 'Smooth').click();
    await button(page, 'Paint').click();
    await button(page, 'Wrap').press('Enter');
    await expect(button(page, 'Wrap')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'paint');
    await button(page, 'Colour #56e5b4').click();
    await button(page, 'Hide tools').click();
    const back = await view(page, 'Back', 'far');
    const front = await view(page, 'Front top left', 'near');
    const stage = page.getByLabel('Creation workshop', { exact: true });
    const rect = (await stage.boundingBox())!;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const touch = browserName === 'chromium' && hasTouch ? await page.context().newCDPSession(page) : undefined;
    if (touch) {
        const start = { x, y: y - 36 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await expect.poll(async () => (await workshopFrame(stage)).equals(front)).toBe(false);
        await picture(page, 'pressed');
        await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await expect.poll(async () => (await workshopFrame(stage)).equals(front)).toBe(true);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 48 }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
    }
    else {
        await page.mouse.move(x, y - 36);
        await expect.poll(async () => (await workshopFrame(stage)).equals(front)).toBe(false);
        await picture(page, 'hover');
        await page.mouse.down();
        await page.mouse.move(x, y + 48);
        await picture(page, 'drag');
        await page.mouse.up();
    }
    await page.mouse.move(0, 0);
    await picture(page, 'after');
    const striped = await view(page, 'Front top left', 'stripe');
    expect(await stripeRows(front)).toBe(0);
    expect(await stripeRows(striped)).toBeGreaterThanOrEqual(66);
    await button(page, 'Undo').click();
    expect((await view(page, 'Front top left', 'undo')).equals(front)).toBe(true);
    await button(page, 'Redo').click();
    expect((await view(page, 'Front top left', 'redo')).equals(striped)).toBe(true);
    const after = await view(page, 'Back', 'far-after');
    expect(after.equals(back)).toBe(true);
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.surface).toBe('Smooth');
    const faces = item.sketch.faceInks ?? {};
    expect(new Set(Object.values(faces))).toEqual(new Set([8]));
    expect(new Set(Object.keys(faces).map((key) => Number(key) % 6))).toEqual(new Set([2, 4]));
    expect(Object.keys(faces).length).toBeGreaterThanOrEqual(15);
});

test('only paint the facing side of a single block', async ({ page, hasTouch }) => {
    await button(page, 'Draw mine').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('Home');
    await button(page, 'Paint').click();
    await button(page, 'Wrap').click();
    await button(page, 'Colour #56e5b4').click();
    await button(page, 'Hide tools').click();
    const back = await view(page, 'Back', 'back');
    const front = await view(page, 'Front', 'front');
    const stage = page.getByLabel('Creation workshop', { exact: true });
    if (hasTouch) {
        await stage.tap();
    }
    else {
        await stage.click();
    }
    await page.mouse.move(0, 0);
    expect((await view(page, 'Front', 'painted')).equals(front)).toBe(false);
    expect((await view(page, 'Back', 'back-after')).equals(back)).toBe(true);
});
