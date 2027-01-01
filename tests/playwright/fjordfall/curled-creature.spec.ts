import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { drawDisk } from './open-disk-shapes.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawCreature(page: Page) {
    await page.setViewportSize({ width: 820, height: 780 });
    await page.goto('/');
    for (const label of ['Start drawing', 'Draw mine', 'Colour #ffad3c', 'More tools', 'Ellipse']) {
        await button(page, label).click();
    }
    const canvas = page.getByLabel('Drawing canvas');
    const { x, y, radius } = await drawDisk(page, 16);
    await button(page, 'Fill').click();
    await canvas.click();
    await button(page, 'Colour #455366').click();
    await button(page, 'Pencil').click();
    await page.mouse.click(x - radius / 2, y - radius * .48);
    await page.mouse.click(x + radius / 2, y - radius * .48);
    for (
        const label of ['Colour #ffad3c', 'Make 3D', 'Shape', 'Change shape', 'Ball', 'Use shape', 'Draw in 3D', 'Pull']
    ) {
        await button(page, label).click();
    }
    await page.setViewportSize({ width: 480, height: 320 });
    const view = (await page.getByLabel('Creation workshop', { exact: true }).boundingBox())!;
    const start = view.x + view.width / 2;
    const middle = view.y + view.height * .60;
    await page.mouse.move(start, middle);
    await page.mouse.down();
    for (const [dx, dy] of [[115, 0], [128, 10], [132, 26], [125, 42], [107, 48], [95, 42], [93, 30]]) {
        await page.mouse.move(start + dx, middle + dy, { steps: 3 });
    }
    await page.mouse.up();
    await button(page, 'Done').click();
}

test.use({ hasTouch: true });

test('a finish on a curled creature leaves the eyes intact through placement and offline reload', async ({ page, context }) => {
    await drawCreature(page);
    await button(page, 'Paint').tap();
    const finish = button(page, 'Try finishes');
    const magic = button(page, 'Magic paint');
    for (const [width, height] of [[480, 320], [320, 568], [820, 1180], [1366, 768], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'paint-' + width);
        for (const control of [finish, magic]) {
            await expect(control).toBeInViewport({ ratio: .99, timeout: 2000 });
            const box = (await control.boundingBox())!;
            expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
    }
    await expect(finish).toHaveAccessibleDescription(/unlocked/i);
    await expect(magic).toHaveAccessibleDescription(/one colour/i);
    await magic.tap();
    await picture(page, 'magic');
    await page.setViewportSize({ width: 480, height: 320 });
    await picture(page, 'effects-480');
    for (const name of ['Compare', 'Turn view', 'Keep paint', 'Tide']) {
        await expect(button(page, name)).toBeInViewport({ ratio: .99 });
    }
    await button(page, 'Cancel').tap();
    await finish.tap();
    await picture(page, 'finishes-480');
    const lines = await button(page, 'Mechanical').evaluate((control) => {
        const label = document.createRange();
        label.selectNodeContents(control);
        return label.getClientRects().length;
    });
    expect(lines).toBe(1);
    await expect(page.getByRole('combobox', { name: 'Material finish' })).toBeInViewport({ ratio: .99, timeout: 2000 });
    await page.setViewportSize({ width: 390, height: 844 });
    const look = button(page, 'Magical');
    await look.tap();
    await expect(look).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'magical');
    await button(page, 'Cancel').tap();
    await expect(finish).toBeFocused();
    await finish.press('Enter');
    await expect(look).toHaveAttribute('aria-pressed', 'false');
    await look.click();
    await button(page, 'Keep finish').click();
    await button(page, 'Undo').click();
    await button(page, 'Paint').click();
    await finish.click();
    await expect(look).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Done').click();
    await button(page, 'Redo').click();
    await button(page, 'Choose spot').tap();
    await button(page, 'Place here').tap();
    await expect(button(page, 'Saved')).toBeVisible();
    await picture(page, 'placed');
    const creature = (await worldFile(page)).world.objects[0];
    expect(computeVolume(creature.sketch).maxX).toBeGreaterThan(44);
    expect(creature.paintProperties).toEqual({ 2: { style: 'Stardust' } });
    expect(creature.sketch.grid.filter((ink) => ink === 13)).toHaveLength(2);
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects[0]).toEqual(creature);
});
