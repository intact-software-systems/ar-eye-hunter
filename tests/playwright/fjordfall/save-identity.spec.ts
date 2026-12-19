import { expect, test } from '@playwright/test';

import { button, drawBoot, fillSquare, worldFile } from './studio-controls.ts';

test('a resting friend identifies its home beside a namesake paper draft after a delivery', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const step of [
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Fly',
            'Here · Fjordfall',
            'My companion',
            'Send home',
            'Close',
            'Edit world',
            'Worlds',
            'New world',
            'Draw mine'
        ]
    ) {
        await button(page, step).click();
    }
    await button(page, 'Colour #ab74ce').click();
    await fillSquare(page);
    for (const step of ['Make 3D', 'Bring to life', 'Drive', 'Berry', 'Wings and wheels', 'Choose world']) {
        await button(page, step).click();
    }
    const destination = page.getByRole('button', { name: /Fjordfall · 1 object$/ }).first();
    await expect(destination).toContainText('Friend’s home');
    const portrait = await destination.locator('svg path').first().getAttribute('d');
    expect(portrait).toBeTruthy();
    await destination.click();
    await button(page, 'Start driving').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.map((item) => item.name)).toEqual(['Creation 1', 'Creation 2']);
    const worlds = page.getByRole('dialog', { name: 'Local worlds' });
    await expect(worlds.getByRole('button', { name: /^Current world/ })).toContainText('Friend’s home');
    await worlds.getByRole('button', { name: 'Home' }).click();
    const recent = page.getByRole('region', { name: 'Recent projects' }).getByRole('button');
    const paper = recent.filter({ hasText: 'On paper' });
    await expect(paper).toBeVisible();
    await expect(paper.locator('svg path').first()).not.toHaveAttribute('d', portrait!);
    for (const card of [button(page, 'Continue'), recent.filter({ hasText: 'Friend’s home' })]) {
        await expect(card).toContainText('Friend’s home');
        await expect(card.locator('svg path').first()).toHaveAttribute('d', portrait!);
    }
});
