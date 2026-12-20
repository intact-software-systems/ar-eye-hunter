import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { drawRecipe } from '../../../apps/fjordfall/audit/draw-recipe.ts';
import { art } from '../../../apps/fjordfall/audit/strokes.ts';
import { sketches } from '../../../apps/fjordfall/audit/wonder/sketches.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function paintPair(page: Page, travel: 'Drive' | 'Walk') {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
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
    await button(page, travel === 'Drive' ? 'Mark wheel centres' : 'Use painted legs').click({ timeout: 3000 });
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
    await button(page, 'Extra wheels').click();
    await expect(button(page, 'Nose right')).toHaveAttribute('aria-pressed', 'true', { timeout: 1200 });
    await button(page, 'Painted wheels').click();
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

for (const direction of ['left', 'right']) {
    test('compare wheel kits then drive nose ' + direction + ' on a compact phone', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        const mirror = (x: number) => direction === 'left' ? 63 - x : x;
        const recipe = 'car-' + direction;
        art[recipe] = sketches.car.map((
            [ink, tool, points, fill]
        ) => [ink, tool, points.map((n, i) => i % 2 ? n : mirror(n)), fill ? [mirror(fill[0]), fill[1]] : undefined]);
        art[recipe].push([1, 'Brush', [mirror(56), 31]]);
        await page.goto('/');
        await button(page, 'Start drawing').click();
        await button(page, 'Draw mine').click();
        await drawRecipe(page, recipe);
        const nose = 'Nose ' + direction;
        for (const name of ['Make 3D', 'Bring to life', 'Drive', 'Berry', 'Wings and wheels', nose]) {
            await button(page, name).click();
        }
        const compare = page.getByRole('group', { name: 'Compare wheels' });
        await expect(compare).toBeVisible();
        const start = (await compare.boundingBox())!;
        for (const option of ['Painted wheels', 'Extra wheels', 'Painted wheels']) {
            const choice = button(page, option);
            await choice.click();
            await expect(choice).toHaveAttribute('aria-pressed', 'true');
            await expect(button(page, nose)).toHaveAttribute('aria-pressed', 'true');
            await expect(compare).toBeInViewport({ ratio: 1 });
            expect((await compare.boundingBox())!.y).toBeCloseTo(start.y, 0);
        }
        await picture(page, 'compare-' + direction);
        for (const name of ['Choose world', 'Fjordfall · 0 objects', 'Start driving']) {
            await button(page, name).click();
        }
        await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
        await expect(button(page, 'Take flight')).toBeVisible();
        await page.keyboard.down('w');
        await expect(page.getByText(/^[1-9]\d* km\/h$/)).toBeVisible();
        await page.keyboard.up('w');
        await button(page, 'Take flight').click();
        await button(page, 'Land').click();
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        const [car] = world.objects;
        expect(car.forward).toBe(direction === 'left' ? 1 : 3);
        expect(car.travelDesign?.wheels).toBeUndefined();
        const spin = { name: 'Spin', reverse: direction === 'right' };
        expect(car.parts?.map((part) => part.clip)).toMatchObject([spin, spin]);
    });
}
