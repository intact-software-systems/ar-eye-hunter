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
    await button(page, 'More tools').click();
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Ellipse').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + cell / 2;
    const y = box.y + box.height / 2 + cell / 2;
    for (const radius of [17, 5]) {
        await page.mouse.move(x - radius * cell, y - radius * cell);
        await page.mouse.down();
        await page.mouse.move(x + radius * cell, y + radius * cell);
        await page.mouse.up();
    }
}

test('a marked page points to Make 3D and explains how to keep an opening', async ({ page }) => {
    await page.goto('/#studio');
    await drawRing(page);
    const make = button(page, 'Make 3D');
    const sizes = [[1366, 768], [820, 1180], [390, 844], [844, 390], [320, 568], [568, 320]];
    for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await picture(page, 'next-' + width);
        await expect(make).toBeInViewport({ ratio: .98 });
        await expect.soft(make).toContainText(/Next.*Make 3D/, { timeout: 400 });
        const fit = await make.evaluate((button) => {
            const { top, right, bottom, left } = button.getBoundingClientRect();
            return Array.from(button.children).every((child) => {
                const box = child.getBoundingClientRect();
                return box.top >= top && box.bottom <= bottom && box.left >= left && box.right <= right;
            });
        });
        expect.soft(fit, 'Make 3D text at ' + width).toBe(true);
        await expect.soft(make.getByText('Next')).toHaveCSS(
            'color',
            await make.evaluate((button) => getComputedStyle(button).color),
            { timeout: 500 }
        );
        const rect = (await make.boundingBox())!;
        expect.soft(Math.min(rect.width, rect.height), String(width)).toBeGreaterThanOrEqual(44);
    }
    await make.click();
    const hint = page.getByText('Auto-filled · Edit in Openings');
    for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await picture(page, 'fill-' + width);
        await expect.soft(hint).toBeInViewport({ ratio: .98, timeout: 500 });
    }
    await button(page, 'More shapes').click();
    await button(page, 'Blocky').click();
    await expect(hint).toHaveCount(0);
});

test('compare ring shapes offline and drive a hollow ring with an open centre', async ({ page, context, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Start drawing').click();
    await drawRing(page);
    await button(page, 'Make 3D').click();
    await button(page, 'More shapes').click();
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
            'Play in world',
            'Drive',
            'Aqua',
            'Copy here',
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

test('compare two angles, try one opening and return to the unmodified drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await drawRing(page);
    const paper = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Make 3D').click();
    const comparison = page.getByRole('group', { name: 'Compare angles' });
    const angles = comparison.getByRole('img');
    await expect(angles).toBeInViewport({ ratio: .99, timeout: 2000 });
    const original = await angles.screenshot();
    const cancel = button(page, 'Cancel preview');
    const row = (await cancel.boundingBox())!;
    for (const action of [cancel, button(page, 'More shapes'), button(page, 'Use shape')]) {
        await expect(action).toBeInViewport({ ratio: 1 });
        const box = (await action.boundingBox())!;
        expect(box.y).toBeCloseTo(row.y, 0);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await button(page, 'More shapes').click();
    await button(page, 'Clay or plush').click();
    await button(page, 'Show original').click();
    await expect(button(page, 'Use shape')).toBeDisabled();
    await cancel.click();
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'More shapes').click();
    expect(original.equals(await angles.screenshot())).toBe(true);
    await button(page, 'More shapes').click();
    await button(page, 'Blocky').click();
    await button(page, 'Round depth').click();
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'More shapes').click();
    expect(original.equals(await angles.screenshot())).toBe(false);
    await picture(page, 'round-comparison');
    await button(page, 'Openings').click();
    const map = page.getByLabel('Tap a region', { exact: true });
    await expect(map).toBeInViewport({ ratio: .99 });
    const { width, height } = (await map.boundingBox())!;
    await map.click({ position: { x: width * .68, y: height * .5 } });
    await expect(button(page, 'Keep open')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'ring-opening');
    await button(page, 'Undo choice').click();
    await expect(button(page, 'Fill')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel preview').click();
    await button(page, 'Shape').click();
    await expect(page.getByRole('slider', { name: 'Thickness', exact: true })).toHaveValue('6');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].sketch.grid).toEqual(paper.grid);
});

test('find the painted side again while editing without closing the tool', async ({ page }) => {
    await page.goto('/#studio');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Camera', 'Side', 'Done']) {
        await button(page, name).click();
    }
    const view = page.getByLabel('Camera view', { exact: true });
    for (const name of ['Shape', 'Paint', 'Parts', 'Powers']) {
        await button(page, name).click();
        await button(page, 'Painted side').click({ timeout: 2000 });
        await expect(view).toHaveText('Back');
        await expect(button(page, name)).toHaveAttribute('aria-expanded', 'true');
        await button(page, '3D angle').click();
        await expect(view).toHaveText('3D');
    }
});
