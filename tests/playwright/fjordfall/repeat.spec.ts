import { expect, test } from '@playwright/test';
import { button, picture, place, worldFile } from './studio-controls.ts';
test('preview repeated creations, cancel, then place a row in one undo step', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Make copies')).toBeInViewport({ ratio: .99 });
    await button(page, 'Make copies').click();
    await expect(page.getByRole('dialog', { name: 'Make copies' })).toBeVisible();
    await button(page, 'Line').click();
    await expect(button(page, 'Place 3 copies')).toBeEnabled();
    await button(page, 'Cancel').click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
    await button(page, 'Make copies').click();
    await button(page, 'Line').click();
    await expect(button(page, 'Place 3 copies')).toBeInViewport({ ratio: .98 });
    await picture(page, 'repeat-line');
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('Objects · 4')).toBeVisible();
    await expect(button(page, 'Select visible')).toBeInViewport({ timeout: 1500 });
    await expect(page.getByText('3 selected', { exact: true })).toBeInViewport();
    await picture(page, 'repeat-result');
    await button(page, 'View').click();
    await button(page, 'Select visible').click();
    await expect(page.getByText('4 selected', { exact: true })).toBeInViewport();
    await expect(button(page, 'Group')).toBeEnabled();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(4);
    expect(new Set(world.objects.slice(1).map((o) => o.z)).size).toBe(1);
});
test('paint with a drag, clear, and scatter a fresh set around a tapped point', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Make copies').click();
    await button(page, 'Paint').click();
    const canvas = page.getByLabel('Copy preview');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * .18, box.y + box.height * .34);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .82, box.y + box.height * .34, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: /Place [2-9] copies/ })).toBeEnabled();
    await button(page, 'Clear stroke').click();
    await expect(button(page, 'Place copies')).toBeDisabled();
    await button(page, 'Scatter').click();
    await canvas.click({ position: { x: box.width * .5, y: box.height * .45 } });
    await button(page, 'Shuffle').click();
    await expect(button(page, 'Place 5 copies')).toBeEnabled();
    for (const label of await page.getByRole('dialog').locator('label:visible').all()) {
        expect(await label.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await picture(page, 'repeat-scatter');
    await button(page, 'Place 5 copies').click();
    await expect(page.getByText('Objects · 6')).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
});

test('paint a trail by tapping, cancel a drag and position copies by keyboard', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Make copies').click();
    await button(page, 'Paint').click();
    const canvas = page.getByLabel('Copy preview');
    const box = (await canvas.boundingBox())!;
    for (const x of [.28, .72]) {
        await canvas.click({ position: { x: box.width * x, y: box.height * .35 } });
    }
    const commit = page.getByRole('button', { name: /Place [2-9] copies/ });
    await expect(commit).toBeEnabled({ timeout: 1800 });
    const before = await commit.textContent();
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + 10);
    await canvas.dispatchEvent('pointercancel', { bubbles: true, pointerId: 1 });
    await page.mouse.up();
    await expect(commit).toHaveText(before!);
    await button(page, 'Clear stroke').click();
    await page.getByText('Place by coordinates').click();
    for (const x of ['-10', '10']) {
        await page.getByLabel('X position').fill(x);
        await page.getByLabel('Z position').fill('0');
        await button(page, 'Add point').press('Enter');
    }
    await button(page, 'Place 5 copies').click();
    const { world } = await worldFile(page);
    expect(world.objects.slice(1).map((o) => o.x)).toEqual([-10, -5, 0, 5, 10]);
});
