import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('keep the selected swim spot once and steer immediately', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Turn fish'
        ]
    ) {
        await button(page, action).click();
    }
    await picture(page, 'keep-swim');
    const keep = button(page, 'Keep here');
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
        const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', 'Fly', 'Take control', 'Climb']
    ) {
        await button(page, action).click();
    }
    await expect(page.getByText(/Practice only/)).toBeInViewport({ ratio: .98, timeout: 2000 });
    await picture(page, 'practice');
    await button(page, 'Preview here').click();
    await button(page, 'Turn creation').click();
    await button(page, 'Back').click();
    await button(page, 'Preview here').click();
    await picture(page, 'keep-air');
    const keep = button(page, 'Keep here · Take flight');
    await expect(keep).toBeInViewport({ ratio: .98 });
    await keep.click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].abilities?.enabled).toContain('Fly');
});
