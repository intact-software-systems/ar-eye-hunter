import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('keep the selected swim spot once and steer immediately', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Turn fish'
        ]
    ) {
        await button(page, action).click();
    }
    const keep = button(page, 'Keep here');
    const position = page.getByLabel('Release position');
    for (const [width, height] of [[568, 320], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'keep-swim-' + width);
        await expect.soft(position).toHaveText(/^Spot 1 of 8 · Open water$/, { timeout: 500 });
        await expect.soft(button(page, 'Turn fish')).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect.soft(page.getByText(/Your original stays in Fjordfall/)).toBeInViewport({
            ratio: .98,
            timeout: 500
        });
        await expect.soft(keep).toBeInViewport({ ratio: .98, timeout: 500 });
    }
    await button(page, 'Position').press('Enter', { timeout: 1200 });
    await expect(position).toHaveText(/13\.5, 27\.5 · 90°$/);
    await button(page, 'Position').press('Enter');
    await expect(position).toHaveText(/^Spot 1 of 8 · Open water$/);
    await expect(keep).toBeInViewport({ ratio: .98, timeout: 2200 });
    await keep.dblclick();
    await expect(button(page, 'Return to shore')).toBeVisible();
    await button(page, 'Return to shore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].swim).toBeDefined();
});

test('practice is separate from previewing a flight in the current world', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Fly',
            'Take control',
            'Climb'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(page.getByText(/Practice only/)).toBeInViewport({ ratio: .98, timeout: 2000 });
    await picture(page, 'practice');
    await button(page, 'Copy here').click();
    const destination = page.getByText('Preview · Fjordfall · Air', { exact: true });
    const heading = page.getByText(/\d+°/);
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'flight-' + width);
        await expect.soft(heading).toBeHidden({ timeout: 500 });
        await expect.soft(destination).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect.soft(button(page, 'Turn creation')).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect.soft(page.getByText(/Your original stays in Fjordfall/)).toBeInViewport({ ratio: .98 });
    }
    const position = button(page, 'Position');
    await position.press('Enter');
    await expect(heading).toHaveText(/· -?[\d.]+, -?[\d.]+ · 0°/);
    await button(page, 'Turn creation').click();
    await expect(heading).toHaveText(/· -?[\d.]+, -?[\d.]+ · 90°/);
    await position.press('Enter');
    await expect(heading).toBeHidden();
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Back').click();
    await button(page, 'Copy here').click();
    await picture(page, 'keep-air');
    const keep = button(page, 'Keep here · Take flight');
    await expect(keep).toBeInViewport({ ratio: .98 });
    await keep.click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].abilities?.enabled).toContain('Fly');
});
