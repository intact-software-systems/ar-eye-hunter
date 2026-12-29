import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('read every flight direction without overlapping neighbouring controls', async ({ page }) => {
    await page.goto('/#studio');
    for (const label of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Fly', 'Take control']) {
        await button(page, label).click();
    }
    for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const controls = page.getByRole('group', { name: 'Try steering' }).getByRole('button');
        await expect(button(page, 'Climb')).toBeVisible();
        for (const control of await controls.all()) {
            expect(
                await control.evaluate((element) => element.scrollWidth <= element.clientWidth),
                await control.innerText()
            ).toBe(true);
        }
        await button(page, 'Climb').click();
        await expect(button(page, 'Climb')).toHaveAttribute('aria-pressed', 'true');
    }
});

test('keep rippling arms on a swimmer after an offline restart', async ({ page, context }) => {
    await page.goto('/#studio');
    for (const label of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Swim']) {
        await button(page, label).click();
    }
    await page.getByLabel('Personality', { exact: true }).selectOption('Rippling');
    for (const label of ['Choose world', 'Archipelago', 'Release fish', 'Edit world']) {
        await button(page, label).click();
    }
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].swim?.personality).toBe('Rippling');
});
