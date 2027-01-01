import { expect, test } from '@playwright/test';

import { button, drawSquare } from './studio-controls.ts';

test.use({ reducedMotion: 'reduce' });

test('Thickness previews the shape while dragging and commits once on release', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    const slider = page.getByRole('slider', { name: 'Thickness', exact: true });
    const model = page.getByLabel('Creation workshop', { exact: true });
    const mask = [button(page, 'Undo'), button(page, 'Redo')];
    const undo = button(page, 'Undo');
    const start = await slider.inputValue();
    const original = await model.screenshot({ mask });
    const { x, y, width, height } = (await slider.boundingBox())!;
    await page.mouse.move(x + width * .65, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width * .23, y + height / 2, { steps: 6 });
    await expect(slider).not.toHaveValue(start);
    await expect(undo).toBeDisabled();
    const preview = await model.screenshot({ mask });
    expect(preview.equals(original)).toBe(false);

    await page.mouse.up();
    await expect(undo).toBeEnabled();
    expect((await model.screenshot({ mask })).equals(preview)).toBe(true);
    await undo.click();
    await expect(slider).toHaveValue(start);
    await expect(undo).toBeDisabled();
    expect((await model.screenshot({ mask })).equals(original)).toBe(true);
});

test('only the original pointer can finish a drag and cancelled thickness leaves no edit', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    const slider = page.getByRole('slider', { name: 'Thickness', exact: true });
    const model = page.getByLabel('Creation workshop', { exact: true });
    const mask = [button(page, 'Undo'), button(page, 'Redo')];
    const start = await slider.inputValue();
    const original = await model.screenshot({ mask });
    const { x, y, width, height } = (await slider.boundingBox())!;
    for (const interruption of ['pointercancel', 'lostpointercapture']) {
        const pointer = await slider.evaluateHandle((node) => {
            let pointerId = -1;
            node.addEventListener('pointerdown', (event) => {
                if (event instanceof PointerEvent) {
                    pointerId = event.pointerId;
                }
            });
            return () => pointerId;
        });
        await page.mouse.move(x + width * .65, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width * .23, y + height / 2);
        const during = await slider.inputValue();
        const pointerId = await pointer.evaluate((read) => read());
        expect(during).not.toEqual(start);
        await slider.dispatchEvent('pointercancel', { pointerId: pointerId + 1 });
        await expect(slider).toHaveValue(during);

        await slider.dispatchEvent(interruption, { pointerId });
        await expect(slider).toHaveValue(start);
        await page.mouse.move(x + width * .8, y + height / 2);
        await page.mouse.up();
        await expect(slider).toHaveValue(start);
        await expect(button(page, 'Undo')).toBeDisabled();
        expect((await model.screenshot({ mask })).equals(original)).toBe(true);
    }
    await slider.press('End');
    await expect(slider).toHaveValue('16');
});

test('a pending drag cannot overwrite a newer shape or survive closing Shape', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    const shape = button(page, 'Shape');
    await shape.click();
    const slider = page.getByRole('slider', { name: 'Thickness', exact: true });
    const start = await slider.inputValue();
    const { x, y, width, height } = (await slider.boundingBox())!;
    const model = page.getByLabel('Creation workshop', { exact: true });
    const mask = [button(page, 'Undo'), button(page, 'Redo')];
    const original = await model.screenshot({ mask });
    await page.mouse.move(x + width * .8, y + height / 2);
    await page.mouse.down();
    await expect(slider).not.toHaveValue(start);
    await button(page, 'Hide tools').press('Enter');
    await expect(slider).toBeHidden();
    await page.mouse.up();
    await shape.click();
    await expect(button(page, 'Undo')).toBeDisabled();
    expect((await model.screenshot({ mask })).equals(original)).toBe(true);
    const surface = page.getByRole('group', { name: 'Surface', exact: true })
        .getByRole('button', { pressed: false });
    await page.mouse.move(x + width * .8, y + height / 2);
    await page.mouse.down();
    await expect(slider).not.toHaveValue(start);
    await surface.press('Enter');
    await expect(slider).toHaveValue(start);
    await button(page, 'Undo').press('Enter');
    await expect(slider).toHaveValue(start);
    await page.mouse.up();
    await expect(slider).toHaveValue(start);
    await expect(button(page, 'Undo')).toBeDisabled();
});
