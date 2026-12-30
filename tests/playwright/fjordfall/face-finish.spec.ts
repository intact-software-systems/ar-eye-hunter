import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('two Mint faces keep separate finishes through undo, reload and placement', async ({ page }, testInfo) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Shape',
            'Edit details',
            'Edit six views',
            'Expand Front',
            'Face'
        ]
    ) {
        await button(page, name).click();
    }
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    const front = views.getByLabel('Front blocks', { exact: true });
    const finish = page.getByRole('dialog', { name: 'Face finish' });
    const gloss = finish.getByRole('slider', { name: 'Gloss' });
    // Front mirrors the 44 × 16 trout. Pick the centres of cells (30,32) and (27,32).
    async function pick(offset: number) {
        const { width, height } = (await front.boundingBox())!;
        const step = Math.min(width / 46, height / 18);
        const position = { x: width / 2 + offset * step, y: height / 2 + step / 2 };
        if (testInfo.project.use.hasTouch) {
            await front.tap({ position });
        }
        else {
            await front.click({ position });
        }
    }
    await views.getByRole('button', { name: 'Colour #56e5b4', exact: true }).click();
    await pick(.5);
    await pick(3.5);
    await button(page, 'Finish').click();
    await picture(page, 'choose-face');
    await pick(.5);
    await expect(finish).toContainText('Mint');
    await expect(finish).toContainText('Follows paint');
    await expect.soft(finish.getByRole('img', { name: /Front.*column 23, row 9/i })).toBeInViewport();
    await button(page, 'Lights').click();
    await gloss.press('End');
    await finish.getByRole('slider', { name: 'Reflection' }).press('PageUp');
    await expect(gloss).toHaveValue('100');
    await picture(page, 'face-finish');
    await button(page, 'My finishes').click();
    await page.getByLabel('Finish name').fill('Glow');
    await button(page, 'Save finish').click();
    await expect(button(page, 'Use Glow')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Back to views').click();
    await pick(3.5);
    await expect(gloss).toHaveValue('0');
    await expect.soft(finish.getByRole('img', { name: /Front.*column 26, row 9/i })).toBeInViewport();
    await button(page, 'My finishes').click();
    await button(page, 'Use Glow').click();
    await expect(gloss).toHaveValue('100');
    await button(page, 'Use paint finish').click();
    await expect(gloss).toHaveValue('0');
    await button(page, 'Back to views').click();
    await button(page, 'Undo edit').click();
    await pick(3.5);
    await expect(gloss).toHaveValue('100');
    await button(page, 'Use paint finish').click();
    await button(page, 'Back to views').click();
    await button(page, 'Done').click();

    await button(page, 'Paint').click();
    await page.getByText('Surface effects', { exact: true }).click();
    await page.getByLabel('Paint to animate').selectOption('8');
    await expect(page.getByText(/2 blocks use this paint.*custom faces keep their finish/i)).toBeVisible();
    await button(page, 'Lava').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    for (const name of ['Shape', 'Edit details', 'Edit six views', 'Expand Front', 'Finish']) {
        await button(page, name).click();
    }
    await pick(.5);
    await expect(button(page, 'Lights')).toHaveAttribute('aria-pressed', 'true');
    await expect(gloss).toHaveValue('100');
    await button(page, 'Back to views').click();
    await pick(3.5);
    await expect(button(page, 'Lava')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'No effect').click();
    await button(page, 'Back to views').click();
    await front.press('Enter');
    await expect(finish).toContainText('Follows paint');
    for (const name of ['Back to views', 'Done', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.surfaceEffects).toEqual({ 8: 'Lava' });
    expect(item.sketch.faceInks).toEqual({ 12472: 8, 12454: 8 });
    expect(item.sketch.faceFinishes).toEqual({
        12472: { effect: 'Lights', properties: { gloss: 100, reflection: 10, transparency: 0 } },
        12454: { effect: 'None', properties: { gloss: 0, reflection: 0, transparency: 0 } }
    });
});
