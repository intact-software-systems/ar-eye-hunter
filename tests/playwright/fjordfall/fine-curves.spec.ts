import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('compare fine curves without changing the editable drawing or the saved world', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Shape',
            'Edit details',
            'Clay or plush',
            'Use shape',
            'Shape'
        ]
    ) {
        await button(page, name).click();
    }
    const choice = button(page, 'Fine curves');
    await expect(choice).toHaveAttribute('aria-pressed', 'false', { timeout: 2000 });
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const before = await canvas.screenshot();
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect((await canvas.screenshot()).equals(before)).toBe(false);
    await choice.click();
    await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(true);
    await choice.click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].surface).toBe('Smooth');
    expect(JSON.stringify(world)).not.toContain('fineCurves');
});
