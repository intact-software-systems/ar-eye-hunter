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

async function drawPot(page: Page) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(rect.width, rect.height) / 64;
    function at([x, y]: number[]) {
        return [rect.x + rect.width / 2 + (x - 31.5) * step, rect.y + rect.height / 2 + (y - 31.5) * step] as const;
    }
    async function stroke(path: number[][]) {
        await page.mouse.move(...at(path[0]));
        await page.mouse.down();
        for (const point of path.slice(1)) {
            await page.mouse.move(...at(point), { steps: 3 });
        }
        await page.mouse.up();
    }
    await button(page, 'Colour #ffad3c').click();
    await stroke([[20, 24], [44, 24], [44, 42], [20, 42], [20, 24]]);
    await button(page, 'Fill').click();
    await page.mouse.click(...at([32, 32]));
    await button(page, 'Brush').click();
    await stroke([[43, 32], [51, 26], [54, 26], [46, 36], [43, 36]]);
    await button(page, 'Colour #cc4144').click();
    await stroke([[20, 26], [12, 26], [12, 39], [20, 39]]);
    await stroke([[23, 23], [31, 19], [40, 23], [23, 23]]);
    await picture(page, 'teapot');
}

test('walk my blinking teapot and recover its wagging handle offline', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await drawPot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await page.getByRole('dialog', { name: 'Bring to life' }).getByRole('button', { name: 'Face', exact: true })
        .click();
    await button(page, 'Pair').click();
    await button(page, 'Keep face').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Walk').click();
    await button(page, 'Keep for later').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await button(page, 'Parts').click();
    await button(page, 'Rectangle').click();
    const field = page.getByLabel('Select painted columns');
    await field.scrollIntoViewIfNeeded();
    const box = (await field.boundingBox())!;
    await page.mouse.move(box.x + box.width * 8 / 64, box.y + box.height * 23 / 64);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 19.5 / 64, box.y + box.height * 42 / 64, { steps: 3 });
    await page.mouse.up();
    await page.getByLabel('Part name').fill('Handle');
    await button(page, 'Make it move').click();
    await button(page, 'Wheel').click();
    const motion = page.getByRole('dialog', { name: 'Moving part' });
    await expect(motion.getByRole('alert')).toContainText('centre');
    await expect(button(page, 'Keep motion')).toBeDisabled();
    await motion.getByRole('button', { name: 'Cancel' }).click();
    await button(page, 'Make it move').click();
    await button(page, 'Tail').click();
    await page.getByLabel('Try angle').press('End');
    await picture(page, 'wag');
    await button(page, 'Keep motion').click();
    await button(page, 'Play · Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await picture(page, 'walking-pot');
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    const model = (await worldFile(page)).world.objects[0];
    expect(model).toMatchObject({
        faceDesign: { style: 'Pair' },
        travelDesign: { gait: { kind: 'Walk' } },
        parts: [{ name: 'Handle', ability: 'Automatic', clip: { name: 'Swing' } }]
    });
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects[0]).toEqual(model);
});
