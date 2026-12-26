import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('Keep here in shallow water offers a nearby home that survives reopening', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const canvas = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(canvas.width, canvas.height) / 64;
    const x = canvas.x + canvas.width / 2;
    const y = canvas.y + canvas.height / 2;
    // Eight rows can swim over a one-block shelf but need deeper water to live there.
    await page.mouse.move(x - 2.5 * cell, y - 3.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 2.5 * cell, y + 3.5 * cell, { steps: 6 });
    await page.mouse.up();
    for (
        const label of [
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Become fish'
        ]
    ) {
        await button(page, label).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await page.keyboard.press('s', { delay: 3500 });
    await button(page, 'Keep here').click();
    const warning = page.getByText(/Choose deeper open water/);
    const nearby = page.getByRole('button', { name: /^Keep nearby · / });
    await expect(nearby).toBeVisible();
    await expect(warning).toBeVisible();
    await page.keyboard.press('a', { delay: 300 });
    await expect(nearby).toBeHidden();
    await expect(warning).toHaveCount(0);
    await button(page, 'Keep here').click();
    await expect(nearby).toBeEnabled();
    const label = await nearby.innerText();
    expect(label).toContain('from your chosen spot');
    const distance = Number(label.match(/([\d.]+)\s*m from your chosen spot$/)?.[1]);
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeLessThanOrEqual(8);
    for (const [width, height] of [[320, 568], [480, 320], [568, 320], [844, 390]]) {
        await page.setViewportSize({ width, height });
        await expect(nearby).toHaveText(label);
        await picture(page, 'shallow-' + width);
        for (const control of [nearby, button(page, 'Return home'), button(page, 'Dive'), button(page, 'Rise')]) {
            await expect(control).toBeInViewport({ ratio: 1 });
            const frame = (await control.boundingBox())!;
            expect(Math.min(frame.width, frame.height)).toBeGreaterThanOrEqual(44);
            await control.click({ trial: true, timeout: 1500 });
        }
    }
    await nearby.click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await expect(button(page, 'Undo')).toBeVisible();
    for (const label of ['Keep playing', 'Return to shore', 'Edit world']) {
        await button(page, label).click();
    }
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].headingOffset).not.toBeCloseTo(0);
    expect(world.objects[0].swim?.homeDepth).toBeGreaterThan(0);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});
