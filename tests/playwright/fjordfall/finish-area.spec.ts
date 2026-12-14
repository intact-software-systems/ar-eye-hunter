import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('sample a face, gloss its block and undo a whole layer in one step', async ({ page }, info) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Layers',
            'Duplicate layer',
            'Done',
            'Make 3D',
            'Edit six views',
            'Expand Front',
            'Finish'
        ]
    ) {
        await button(page, name).click();
    }
    const front = page.getByLabel('Front blocks', { exact: true });
    const finish = page.getByRole('dialog', { name: 'Face finish' });
    const status = finish.getByRole('status');
    const gloss = finish.getByRole('slider', { name: 'Gloss' });
    // The first filled cell is the upper right corner of the fin, (36,24) on the drawing.
    await front.press('Enter');
    await expect(button(page, 'One face')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Lights').click();
    await button(page, 'One block').press('Space');
    await expect(status).toContainText('One block · 3 faces');
    await expect(finish).toContainText('Mixed');
    await gloss.press('End');
    await button(page, 'Connected colour').click();
    await expect(status).toContainText(/Connected colour · [1-9]\d+ faces/);
    await expect(gloss).toHaveAttribute('aria-valuetext', /Mixed/);
    await gloss.press('End');
    await expect(gloss).toHaveAttribute('aria-valuetext', '100%');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await front.press('Enter');
    if (info.project.use.hasTouch) {
        await button(page, 'Drawing layer').tap();
    }
    else {
        await button(page, 'Drawing layer').click();
    }
    await expect(status).toContainText(/Layer 2 · \d+ faces/);
    await picture(page, 'finish-layer');
    await button(page, 'Lava').click();
    await expect(button(page, 'Lava')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const name of ['Edit six views', 'Expand Front', 'Finish']) {
        await button(page, name).click();
    }
    if (info.project.name === 'desktop') {
        const pen = await page.context().newCDPSession(page);
        const { x, y, width, height } = (await front.boundingBox())!;
        const step = Math.min(width / 46, height / 18);
        for (const type of ['mousePressed', 'mouseReleased'] as const) {
            await pen.send('Input.dispatchMouseEvent', {
                type,
                pointerType: 'pen',
                button: 'left',
                buttons: type === 'mousePressed' ? 1 : 0,
                x: x + width / 2 - 5.5 * step,
                y: y + height / 2 - 7.5 * step
            });
        }
        await pen.detach();
    }
    else {
        await front.press('Enter');
    }
    await expect(button(page, 'Lights')).toHaveAttribute('aria-pressed', 'true');
    await expect(gloss).toHaveValue('100');
    await button(page, 'One block').click();
    await picture(page, 'finish-block');
    for (const name of ['Back to views', 'Done', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    const properties = { gloss: 100, reflection: 0, transparency: 0 };
    expect(item.sketch.faceFinishes).toEqual({
        9433: { effect: 'None', properties },
        9434: { effect: 'None', properties },
        9436: { effect: 'Lights', properties }
    });
    expect(item.sketch.faceInks).toBeUndefined();
});
