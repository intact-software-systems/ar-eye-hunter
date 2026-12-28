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

async function brush(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Brush').click();
    await button(page, 'Drawing options').click();
    const pressure = page.getByLabel('Pen pressure');
    await expect(pressure).not.toBeChecked({ timeout: 1500 });
    await page.getByLabel('Stroke width').selectOption('9');
    await pressure.check({ timeout: 2000 });
    await picture(page, 'pen-settings');
    await button(page, 'Done').click();
    const canvas = page.getByLabel('Drawing canvas');
    const area = (await canvas.boundingBox())!;
    const step = Math.min(area.width, area.height) / 64;
    return { canvas, area, step };
}

test('pen pressure leaves mouse and touch brush widths unchanged', async ({ page }, info) => {
    const { canvas } = await brush(page);
    if (info.project.name === 'desktop') {
        await canvas.click();
    }
    else {
        await canvas.tap();
    }
    const grid = (await worldFile(page)).world.sketch.grid;
    expect(grid.filter(Boolean)).toHaveLength(81);
});

test('taper one pen stroke and undo the entire mark @chromium-touch', async ({ page }) => {
    const { area, step } = await brush(page);
    const pen = await page.context().newCDPSession(page);
    async function draw(type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', column: number, force: number) {
        await pen.send('Input.dispatchMouseEvent', {
            type,
            pointerType: 'pen',
            button: 'left',
            buttons: type === 'mouseReleased' ? 0 : 1,
            force,
            x: area.x + area.width / 2 + (column - 31.5) * step,
            y: area.y + area.height / 2 + .5 * step
        });
    }
    const palm = () =>
        pen.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: area.x + area.width / 2, y: area.y + area.height / 3 }]
        });
    await palm();
    await draw('mousePressed', 8, .02);
    await pen.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await palm();
    await pen.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await draw('mouseMoved', 48, 1);
    await draw('mouseReleased', 48, 0);
    await picture(page, 'pen-taper');
    await button(page, 'Undo').click();
    await expect(button(page, 'Clear')).toHaveCount(0);
    await button(page, 'Redo').click();
    const grid = (await worldFile(page)).world.sketch.grid;
    const count = (x: number) => grid.filter((value, index) => index % 64 === x && value).length;
    expect([count(8), count(28), count(48)]).toEqual([1, 5, 9]);
});
