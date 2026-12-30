import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place,
    placementPrecision
} from './studio-controls.ts';

test('touch controls and materials stay usable after rotation', async ({ page }) => {
    await page.goto('/#studio');
    const material = page.getByLabel('Material');
    await expect(material).toBeVisible();
    expect(await material.evaluate((control) => control.clientWidth)).toBeGreaterThanOrEqual(95);
    await material.selectOption({ label: 'Steel' });
    await button(page, 'Brush').tap();
    const field = page.getByLabel('Drawing canvas');
    const rect = (await field.boundingBox())!;
    await field.tap({ position: { x: rect.width * 0.35, y: rect.height * 0.42 } });
    await place(page);
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: viewport.height, height: viewport.width });
    await picture(page, 'rotated');
    await button(page, 'Drive').tap();
    await button(page, 'Keep ability').tap();
    await button(page, 'Enter world').tap();
    await button(page, 'Drive Creation 1').tap();
    await expect(button(page, 'Gas')).toBeVisible();
    await button(page, 'Lights').tap();
    await expect(page.getByText('Lights on')).toBeVisible();
    await button(page, 'Exit Creation 1').tap();
    await expect(button(page, 'Gas')).toBeHidden();
});

test('collapsed placement remains accessible after rotation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Ideas').tap();
    await button(page, 'Use starter').tap();
    await button(page, 'Make 3D').tap();
    await button(page, 'Place in world').tap();

    await page.setViewportSize({ width: 844, height: 390 });
    await button(page, 'More tools').tap();
    await button(page, 'Place').tap();
    await button(page, 'Build tools').tap();
    await expect(button(page, 'Creation 1')).toBeVisible();
});

test('map covers the near corners even with a tall portrait canvas', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Ideas').tap();
    await button(page, 'Use starter').tap();
    await button(page, 'Make 3D').tap();
    await button(page, 'Place in world').tap();

    await button(page, 'View').tap();
    const canvas = page.getByLabel('Fjordfall landscape');
    const bounds = (await canvas.boundingBox())!;
    await canvas.tap({ position: { x: bounds.width - 4, y: bounds.height - 4 } });
    await placementPrecision(page);
    expect(Number(await page.getByRole('spinbutton', { name: 'X' }).inputValue())).toBeGreaterThan(18);
    expect(Number(await page.getByRole('spinbutton', { name: 'Z' }).inputValue())).toBeGreaterThan(18);
});

test(
    'two fingers pan placement across the ground without placing an object',
    { tag: '@chromium-touch' },
    async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Ideas').tap();
        await button(page, 'Use starter').tap();
        await button(page, 'Make 3D').tap();
        await button(page, 'Place in world').tap();
        const canvas = page.getByLabel('Fjordfall landscape');
        const box = (await canvas.boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        const touch = await page.context().newCDPSession(page);
        const points = (dx: number) => [{ id: 1, x: x - 60 + dx, y }, { id: 2, x: x + 60 + dx, y }];
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
        for (const dx of [30, 60, 90, 120, 150]) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(dx) });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await canvas.tap();
        await placementPrecision(page);
        expect(Number(await page.getByRole('spinbutton', { name: 'X' }).inputValue())).toBeLessThan(-1);
    }
);

test('a visible vehicle can be driven through the gap in a sparse drawing', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    const field = page.getByLabel('Drawing canvas');
    await field.tap();
    await place(page);
    await button(page, 'Drive').tap();
    await button(page, 'Keep ability').tap();
    await button(page, 'Draw').last().tap();
    const { width, height } = (await field.boundingBox())!;
    await field.tap({ position: { x: width * 0.1, y: height * 0.3 } });
    await field.tap({ position: { x: width * 0.9, y: height * 0.7 } });
    await button(page, 'Make 3D').tap();
    await button(page, 'Place in world').tap();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'Z' }).fill('8.5');
    await button(page, 'Place').tap();
    await button(page, 'Build tools').tap();
    await button(page, 'Drive').tap();
    await button(page, 'Keep ability').tap();
    await button(page, 'Enter world').tap();
    await expect(button(page, 'Drive Creation 1')).toBeVisible();
    await button(page, 'Drive Creation 1').tap();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});

test('interaction follows the visible landscape when rotating during play', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await page.getByLabel('Drawing canvas').tap();
    await button(page, 'Make 3D').tap();
    await button(page, 'Place in world').tap();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'X' }).fill('1.6');
    await button(page, 'Place').tap();
    await button(page, 'Build tools').tap();
    await button(page, 'Drive').tap();
    await button(page, 'Keep ability').tap();
    await button(page, 'Enter world').tap();
    const drive = button(page, 'Drive Creation 1');
    await expect(drive).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(drive).toBeHidden();
    await page.setViewportSize({ width: 844, height: 390 });
    await drive.tap();
    await expect(button(page, 'Gas')).toBeVisible();
});

test('solo Build drag brush supports touch taps and resets on leaving Build', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').tap();
    await button(page, 'Use starter').tap();
    await place(page);
    await button(page, 'Shape').tap();
    await button(page, 'Paint').tap();
    await button(page, 'Colour #56e5b4').tap();
    const toggle = button(page, 'Drag brush');
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/drag the background to orbit/i)).toBeInViewport({ ratio: 1 });
    await page.getByLabel('Brush size').selectOption('3');
    await picture(page, 'drag-brush');
    const canvas = page.getByLabel('Fjordfall landscape', { exact: true });
    await canvas.tap();
    await button(page, 'Undo').tap();
    await expect(button(page, 'Creation 1')).toBeAttached();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).tap();
    await button(page, 'Build').tap();
    await button(page, 'Creation 1').tap();
    await button(page, 'Shape').tap();
    await button(page, 'Paint').tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test(
    'a workshop stroke cancels when the other finger touches a control',
    { tag: '@chromium-touch' },
    async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        await button(page, 'Ideas').tap();
        await button(page, 'Use starter').tap();
        await button(page, 'Make 3D').tap();
        await button(page, 'Paint').tap();
        const colour = button(page, 'Colour #ffad3c');
        await colour.tap();
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        const box = (await canvas.boundingBox())!;
        const model = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const swatch = (await colour.boundingBox())!;
        const control = { id: 2, x: swatch.x + swatch.width / 2, y: swatch.y + swatch.height / 2 };
        const redo = button(page, 'Redo');
        await canvas.tap();
        await button(page, 'Undo').tap();
        await expect(redo).toBeEnabled();

        const touch = await page.context().newCDPSession(page);
        for (const [first, second] of [[control, model], [model, control]]) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] });
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await expect(redo).toBeEnabled({ timeout: 2000 });
        }
    }
);
