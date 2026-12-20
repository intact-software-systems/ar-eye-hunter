import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';
test('steer a swimmer, change its home and reopen offline with one resident', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const label of [
            'Start drawing',
            'Try the trout',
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
    await page.keyboard.down('a');
    await page.waitForTimeout(350);
    await page.keyboard.up('a');
    await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 1800 });
    await button(page, 'Keep here').click({ timeout: 3000 });
    await expect(button(page, 'Draw another')).toBeInViewport({ ratio: .98 });
    await picture(page, 'kept');
    await button(page, 'Keep playing').click();
    await page.keyboard.down('w');
    await page.waitForTimeout(480);
    await page.keyboard.up('w');
    await button(page, 'Return home').click();
    await button(page, 'Return to shore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].headingOffset).not.toBeCloseTo(0);
    expect(world.objects[0].swim?.homeDepth).toBeGreaterThan(0);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects).toEqual(world.objects);
});

test('change a flight home twice, undo the second and keep the first altitude', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    for (
        const label of [
            'Start drawing',
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Fly',
            'Preview here',
            'Keep here · Take flight'
        ]
    ) {
        await button(page, label).click();
    }
    async function climb() {
        await expect(button(page, 'Ascend')).toBeVisible();
        await page.keyboard.down('r');
        await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 3500 });
        await page.keyboard.up('r');
        await expect(page.getByText(/Away from home/)).toBeVisible({ timeout: 2500 });
        await button(page, 'Keep here').click();
        await expect(button(page, 'Draw another')).toBeVisible();
    }
    await climb();
    await picture(page, 'flight');
    await button(page, 'Keep playing').click();
    await climb();
    await button(page, 'Undo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const [first] = (await worldFile(page)).world.objects;
    expect(first.height).toBeGreaterThan(0);
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [second] = world.objects;
    expect(second.id).toBe(first.id);
    expect(second.height).toBeGreaterThan(first.height!);
});
