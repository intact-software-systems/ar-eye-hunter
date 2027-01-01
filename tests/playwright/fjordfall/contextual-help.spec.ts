import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('current tool hints and skipping the tour preserve a handmade drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    const canvas = page.getByLabel('Drawing canvas', { exact: true });
    await expect(canvas).toBeVisible();
    const unit = (await canvas.boundingBox())!.width / 64;
    for (const [x, y] of [[28, 28], [28, 32], [28, 36], [32, 36], [36, 36]]) {
        await canvas.click({ position: { x: (x + .5) * unit, y: (y + .5) * unit } });
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await worldFile(page);
    expect(original.world.sketch.grid.filter(Boolean)).toHaveLength(5);
    await button(page, 'Close').click();

    const guide = page.getByRole('dialog', { name: 'Field guide' });
    const hint = guide.getByRole('region', { name: 'Tool hint' });
    for (const tool of [/Pencil.*grid/i, /Paint.*face/i, /Place.*drag/i]) {
        if (await button(page, 'More tools').isVisible()) {
            await button(page, 'More tools').click();
        }
        await button(page, 'Guide').click();
        await expect(hint).toContainText(tool);
        await button(page, 'Dismiss hint').click();
        await expect(hint).toBeHidden();
        await guide.getByRole('searchbox').fill('Boat');
        await expect(guide.getByRole('img', { name: 'Boat demonstration' })).toBeVisible();
        await expect(button(page, 'Start door')).toHaveCount(0);
        await guide.getByRole('searchbox').clear();
        await button(page, 'Play quick tour').click();
        await button(page, 'Next').click();
        await expect(guide).toContainText('For a new drawing, choose Shape → Change shape', { timeout: 1500 });
        const fish = guide.getByLabel('Practice trout');
        await expect(fish).toBeVisible({ timeout: 1800 });
        const view = await fish.screenshot();
        await button(page, 'Turn trout').click();
        await expect.poll(async () => view.equals(await fish.screenshot())).toBe(false);
        await button(page, 'Skip tour').click();
        await expect(guide).toBeHidden();
        if (await canvas.isVisible()) {
            await button(page, 'Make 3D').click();
            await button(page, 'Paint').click();
        }
        else if (await button(page, 'Place in world').isVisible()) {
            await expect(button(page, 'Paint')).toHaveAttribute('aria-pressed', 'true');
            await button(page, 'Place in world').click();
        }
        else {
            await button(page, 'Place').click();
        }
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch.grid).toEqual(original.world.sketch.grid);
});

for (const size of ['default', '568 × 320', '480 × 320']) {
    test('Boat highlights one working action through placement · ' + size, async ({ page }) => {
        if (size !== 'default') {
            await page.setViewportSize({ width: parseInt(size), height: 320 });
        }
        await page.goto('/#studio');
        await button(page, 'More tools').click();
        await button(page, 'Guide').click();
        await button(page, 'Start boat').click();
        const next = page.locator('button[aria-current="step"]');
        const strip = page.getByTitle('Dismiss challenge');
        for (
            const action of [
                'Make 3D',
                'Powers',
                'Abilities',
                'Float',
                'Keep ability',
                'Choose spot',
                'Place here'
            ]
        ) {
            await expect(next).toHaveAccessibleName(action);
            await expect(strip).toContainText(action, { useInnerText: true, timeout: 3000 });
            await expect(strip).toBeInViewport({ ratio: 1 });
            await expect(next).toBeInViewport({ ratio: .9 });
            await next.click();
        }
        await expect(button(page, 'Boat complete')).toBeVisible();
        await expect(next).toHaveCount(0);
    });
}

test('searching the guide gives the workshop route to powers and placement', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'More tools').click();
    await button(page, 'Guide').click();
    const guide = page.getByRole('dialog', { name: 'Field guide' });
    const search = guide.getByRole('searchbox');
    await search.fill('Choose spot');
    await expect(guide).toContainText('Choose spot');
    await expect.soft(guide).not.toContainText('Choose Choose');
    await search.fill('Create 3D');
    await expect(guide).toContainText('Powers → Abilities');
});
