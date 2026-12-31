import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { AREA } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { button, worldFile } from './studio-controls.ts';

const eyes = {
    version: 1,
    style: 'Pair',
    personality: 'Curious',
    face: AREA * 6,
    tint: 0xde8032,
    flip: false
} as const;
async function editBoot(page: Page, face: number, faceDesign?: typeof eyes) {
    const base = createWorld('boot');
    const grid = base.sketch.grid.map((_, i) => i < 4 ? 3 : 0);
    const fin = { asset: 'striped-fin', revision: '1', flip: true, tint: 0x223344, face };
    const boot = {
        ...createObject(base, 'boot', { x: 0, z: 7 }),
        sketch: { ...base.sketch, depth: 3, grid },
        faceDesign,
        swimDesign: { version: 1, heading: 'Right', fin }
    };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'boot.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...base, objects: [boot] }))
    });
    await button(page, 'Creation 1').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Shape').click();
    return boot;
}

test('repair a fin before trimming away its layer, cancel or keep the exact new face', async ({ page, hasTouch }) => {
    const boot = await editBoot(page, AREA * 6);
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
    await depth.press('ArrowLeft');
    const review = page.getByRole('dialog', { name: 'Review changes' });
    const update = review.getByRole('button', { name: 'Update creation' });
    await expect(update).toBeDisabled();
    await review.getByRole('button', { name: 'Remove fin' }).click();
    await expect(update).toBeEnabled();
    await review.getByRole('button', { name: 'Cancel' }).click();
    await expect(depth).toHaveValue('3');
    await depth.press('ArrowLeft');
    await expect(update).toBeDisabled();
    const drawing = review.getByLabel('Fin position blocks');
    if (hasTouch) {
        const box = (await drawing.boundingBox())!;
        await drawing.tap({ position: { x: box.width * .3, y: box.height * .5 } });
    }
    else {
        await drawing.press('ArrowLeft');
        await drawing.press('Enter');
    }
    await expect(review.getByText(/Left edge/)).toBeVisible();
    const marker = await drawing.screenshot();
    const visible = await page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const pen = canvas.getContext('2d')!;
        pen.drawImage(image, 0, 0);
        const pixels =
            pen.getImageData(image.width * .18, image.height * .35, image.width * .14, image.height * .3).data;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 1] > 180 && pixels[i + 1] > pixels[i] + 60) {
                return true;
            }
        }
        return false;
    }, marker.toString('base64'));
    expect(visible, 'A bright marker identifies the selected left block').toBe(true);
    expect(await review.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await update.click();
    await expect(depth).toHaveValue('2');
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0]).toMatchObject({
        sketch: { depth: 2, grid: boot.sketch.grid },
        swimDesign: { ...boot.swimDesign, fin: { ...boot.swimDesign.fin, face: AREA * 6 } }
    });
});

test('return to six views after removing a fin with its block', async ({ page }) => {
    await editBoot(page, 3 * 6 + 4);
    await button(page, 'Edit details').click();
    await button(page, 'Edit six views').click();
    const views = page.getByRole('dialog', { name: 'Edit six views' });
    await views.getByRole('button', { name: 'Remove', exact: true }).click();
    await views.getByLabel('Front blocks').press('Enter');
    const review = page.getByRole('dialog', { name: 'Review changes' });
    await review.getByRole('button', { name: 'Remove fin' }).click();
    await review.getByRole('button', { name: 'Update creation' }).click();
    await expect(views.getByText('11 blocks')).toBeVisible();
    await expect(views.getByRole('status')).not.toContainText('Cannot change');
    await views.getByRole('button', { name: 'Done' }).click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].swimDesign).toEqual({ version: 1, heading: 'Right' });
});
test('repair eyes and a fin together before trimming their shared support', async ({ page, hasTouch }) => {
    await editBoot(page, AREA * 6, eyes);
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('ArrowLeft');
    const review = page.getByRole('dialog', { name: 'Review changes' });
    const update = review.getByRole('button', { name: 'Update creation' });
    await review.getByRole('button', { name: 'Remove fin' }).click();
    await expect(update).toBeDisabled();
    const picker = review.getByLabel('Face position blocks');
    if (hasTouch) {
        const box = (await picker.boundingBox())!;
        await picker.tap({ position: { x: box.width * .3, y: box.height * .5 } });
    }
    else {
        await picker.press('Enter');
    }
    await expect(update).toBeEnabled();
    expect(await review.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await update.click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].faceDesign).toEqual({ ...eyes, face: AREA * 6 + 5 });
    expect(world.objects[0].swimDesign).toEqual({ version: 1, heading: 'Right' });
});
