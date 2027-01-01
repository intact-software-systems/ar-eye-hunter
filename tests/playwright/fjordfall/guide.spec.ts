import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

for (
    const [name, ability, objective] of [
        ['Car', 'Drive', 'Drive your car across the bridge.'],
        ['Companion', 'Follow', 'Walk away and watch your fox follow you.'],
        ['House', 'Light up', 'Switch on the lights in your cabin.']
    ]
) {
    test('learn to build a ' + name + ' and keep progress', async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Help').click();
        const guide = page.getByRole('dialog', { name: 'Field guide' });
        await guide.getByRole('searchbox').fill(name);
        await expect(guide.getByText(objective)).toBeVisible({ timeout: 1500 });
        await expect(guide.getByRole('img', { name: name + ' demonstration' })).toBeVisible();
        if (name === 'Companion') {
            await picture(page, 'companion-guide');
        }
        await button(page, 'Start ' + name.toLowerCase()).click();
        await button(page, 'Make 3D').click();
        await expect(page.getByTitle('Dismiss challenge')).toContainText(ability);
        await button(page, 'Powers').click();
        await button(page, 'Abilities').click();
        await button(page, ability).click();
        await button(page, 'Keep ability').click();
        await button(page, 'Place in world').click();
        await expect(page.getByTitle('Dismiss challenge')).not.toContainText('complete');
        await button(page, 'Place').click();
        await expect(button(page, name + ' complete')).toBeVisible();
        await page.reload();
        await button(page, 'Help').click();
        await expect(guide.getByText(name + ' complete')).toBeVisible();
        await expect(guide.getByText(/^(Car|House|Companion) complete$/)).toHaveCount(1);
    });
}

test('a narrow field guide shows a legible demonstration and releases it on close', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/#studio');
    await button(page, 'More tools').click();
    await button(page, 'Help').click();
    const demo = page.getByRole('img', { name: 'Companion demonstration', includeHidden: true });
    expect((await demo.boundingBox())!.width).toBeGreaterThanOrEqual(72);
    const guide = page.getByRole('dialog', { name: 'Field guide' });
    await guide.getByRole('searchbox').fill('Draw in 3D');
    await expect(guide).toContainText(/Pencil.*Pull.*Undo.*Done/, { timeout: 2000 });
    await guide.getByRole('searchbox').clear();
    await expect(demo).toBeVisible();
    await button(page, 'Close guide').click();
    await expect(demo).toHaveCount(0, { timeout: 1000 });
});

test('the fox stays behind its walker with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Help').click();
    const demo = page.getByRole('img', { name: 'Companion demonstration' });
    const fox = demo.locator('g');
    await expect(fox).toHaveCSS('animation-name', 'none');
    const animal = (await fox.boundingBox())!;
    const walker = (await demo.locator('path').boundingBox())!;
    expect(animal.x).toBeGreaterThanOrEqual((await demo.boundingBox())!.x);
    expect(animal.x + animal.width + 4).toBeLessThan(walker.x);
});
