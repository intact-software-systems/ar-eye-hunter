import { expect, test, type Page } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

async function paintPair(page: Page, travel: 'Drive' | 'Walk') {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    const paper = page.getByLabel('Drawing canvas');
    const box = (await paper.boundingBox())!;
    const size = Math.min(box.width, box.height);
    const x = (column: number) => box.x + box.width / 2 + (column - 31.5) * size / 64;
    const y = (row: number) => box.y + box.height / 2 + (row - 31.5) * size / 64;
    await button(page, 'Rectangle').click();
    await page.mouse.move(x(8), y(22));
    await page.mouse.down();
    await page.mouse.move(x(55), y(35));
    await page.mouse.up();
    await button(page, 'Fill').click();
    await paper.click();
    await button(page, 'Colour #12151c').click();
    await button(page, 'Brush').click();
    await page.getByLabel('Brush width').selectOption('9');
    for (const column of [16, 47]) {
        await page.mouse.click(x(column), y(38));
    }
    for (const label of ['Make 3D', 'Bring to life', travel]) {
        await button(page, label).click();
    }
    await button(page, travel === 'Drive' ? 'Use painted wheels' : 'Use painted legs').click({ timeout: 3000 });
    const drawing = page.getByLabel('Mark moving parts');
    const bounds = (await drawing.boundingBox())!;
    expect(bounds.height).toBeCloseTo(bounds.width, 0);
    await picture(page, 'mark-joints');
    for (const column of [16, 47]) {
        await drawing.click({ position: { x: bounds.width * (column + .5) / 64, y: bounds.height * 38.5 / 64 } });
    }
    await button(page, 'Nose right').click();
    const arrow = drawing.getByRole('img', { name: 'Travels right' });
    await expect(arrow).toBeVisible({ timeout: 1200 });
    expect((await arrow.boundingBox())!.x).toBeGreaterThan(bounds.x + bounds.width / 2);
    await button(page, 'Preview motion').click();
}

test('mark and drive the painted wheels without fitting a second set', async ({ page }) => {
    await paintPair(page, 'Drive');
    await picture(page, 'painted-wheels');
    await button(page, 'Move joints').click();
    await expect.soft(button(page, 'Nose right')).toHaveAttribute('aria-pressed', 'true', { timeout: 1100 });
    await expect.soft(page.getByText(/2 of 2 · Arrows/)).toBeVisible({ timeout: 1100 });
    await expect(button(page, 'Back to preview')).toBeVisible({ timeout: 1100 });
    await button(page, 'Back to preview').click();
    for (const choice of ['Choose world', 'Grasslands', 'Start driving', 'Edit world']) {
        await button(page, choice).click();
    }
    const { world } = await worldFile(page);
    const car = world.objects.find((item) => item.abilities?.enabled.includes('Drive'))!;
    expect(car.forward).toBe(3);
    expect(car.travelDesign?.wheels).toBeUndefined();
    expect(car.parts?.map((part) => part.clip?.name)).toEqual(['Spin', 'Spin']);
    expect(car.parts?.map((part) => part.pivot % 4096)).toEqual([38 * 64 + 16, 38 * 64 + 47]);
});

test('painted legs launch a walker with its own articulated feet', async ({ page }) => {
    await paintPair(page, 'Walk');
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    await expect(button(page, 'Start walking')).toBeVisible({ timeout: 2000 });
    await button(page, 'Start walking').click();
    await button(page, 'Edit world').click();
    const walker = (await worldFile(page)).world.objects.find((item) => item.travelDesign?.gait);
    expect(walker?.travelDesign?.gait).toMatchObject({ kind: 'Walk', painted: true });
    expect(walker?.parts?.map((part) => part.clip?.name)).toEqual(['Swing', 'Swing']);
});
