import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawRing(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Ellipse').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + cell / 2, y = box.y + box.height / 2 + cell / 2;
    for (const radius of [17, 5]) {
        await page.mouse.move(x - radius * cell, y - radius * cell);
        await page.mouse.down();
        await page.mouse.move(x + radius * cell, y + radius * cell);
        await page.mouse.up();
    }
}

test('compare ring shapes offline and drive a hollow ring with an open centre', async ({ page, context, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Start drawing').click();
    await drawRing(page);
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'choices');
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 568 });
    await picture(page, 'compact');
    const thumbnails = new Set<string>();
    for (const name of ['Puffy', 'Blocky', 'Solid', 'Tube', 'Flat', 'Soft', 'Hollow']) {
        const profile = button(page, name);
        await expect(profile).toBeInViewport({ ratio: 1 });
        const box = (await profile.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        const image = profile.getByRole('img');
        if (name === 'Hollow') {
            await expect(image).toHaveAccessibleName(/cutaway/i);
        }
        thumbnails.add((await image.screenshot()).toString('base64'));
        if (hasTouch) {
            await profile.tap();
        }
        else {
            await profile.press('Enter');
        }
        await expect(profile).toHaveAttribute('aria-pressed', 'true');
    }
    expect(thumbnails.size).toBe(7);
    await picture(page, 'cutaway');
    await page.setViewportSize(viewport);
    const hollow = button(page, 'Hollow').getByRole('img');
    const original = await hollow.screenshot();
    await page.getByLabel('Fill colour').selectOption({ label: 'Gold · Paint' });
    await expect.poll(async () => original.equals(await hollow.screenshot())).toBe(false);
    await button(page, 'Flat').click();
    await button(page, 'Undo choice').click();
    await expect(button(page, 'Hollow')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'hollow');
    for (
        const name of [
            'Use shape',
            'Bring to life',
            'Drive',
            'Aqua',
            'Choose world',
            'Fjordfall · 0 objects',
            'Start driving'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    const model = (await worldFile(page)).world.objects[0];
    function column(x: number) {
        const pixel = 32 * 64 + x;
        const { grid, depth, overrides } = model.sketch;
        return Array.from({ length: depth }, (_, z) => overrides[z * 4096 + pixel] ?? grid[pixel]);
    }
    expect(model.abilities?.enabled).toContain('Drive');
    expect(column(32)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(column(43)).toEqual([2, 0, 0, 0, 0, 2]);
    expect(column(49)).toEqual([4, 4, 4, 4, 4, 4]);
    await page.reload();
    expect((await worldFile(page)).world.objects[0].sketch).toEqual(model.sketch);
});
