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
