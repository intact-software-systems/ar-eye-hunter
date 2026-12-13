import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('release a swimming copy and keep the original drawing private', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Place in world')).toBeVisible();
    await button(page, 'Bring to life').click();
    await button(page, 'Swim').click();
    await button(page, 'Pause preview').click();
    await picture(page, 'swim');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await picture(page, 'lagoon');
    await button(page, 'Back').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await picture(page, 'shore');
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].swim?.mode).toBe('Free swim');
    await button(page, 'Fjordfall · 0 objects · 2').click();
    await button(page, 'Create').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    const original = await worldFile(page);
    expect(original.world.objects).toEqual([]);
    expect(original.world.sketch).toEqual(world.objects[0].sketch);
});

test('adjust speed without replacing the preview graphics context', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Swim').click();
    const canvas = page.getByLabel('Swimming preview');
    await canvas.evaluate((node: HTMLCanvasElement) => {
        const getContext = node.getContext.bind(node);
        node.getContext = ((...args: Parameters<HTMLCanvasElement['getContext']>) => {
            node.dataset.reopened = 'true';
            return getContext(...args);
        }) as HTMLCanvasElement['getContext'];
    });
    const speed = page.getByRole('dialog').getByRole('slider');
    await speed.press('ArrowRight');
    await speed.press('ArrowRight');
    await expect(speed).toHaveValue('4');
    await button(page, 'Stay nearby').click();
    await expect(canvas).not.toHaveAttribute('data-reopened', 'true', { timeout: 800 });
});
