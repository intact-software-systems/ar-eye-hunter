import { expect, test } from '@playwright/test';
import { meet, prepareSecondFriend } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

test('choose by starter silhouette in portrait and landscape', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        for (const choice of ['Trout', 'Boat', 'Plane', 'Door', 'Car', 'House', 'Tree']) {
            const option = button(page, choice);
            await expect(option.locator('svg rect').first()).toBeVisible({ timeout: 1500 });
            await expect(option).toBeInViewport({ ratio: .99 });
        }
        await expect(button(page, 'Use starter')).toBeInViewport({ ratio: .99 });
        await picture(page, 'starter-list-' + width);
    }
});

test('recognise a friend by the place where they live', async ({ page }) => {
    await meet(page, 'Flipper');
    await button(page, 'My friends').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText('Make 3D → Play in world → Make a friend');
    const card = page.getByRole('img', { name: 'Home in Fjordfall' });
    await expect(card).toBeInViewport({ ratio: 1, timeout: 1500 });
    await picture(page, 'friend-home');
});

for (const surface of ['Draw another view', 'Draw on a grid']) {
    test('enlarge and restore the drawing plane in ' + surface, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape', 'Edit details', surface]) {
            await button(page, name).click();
        }
        const dialog = page.getByRole('dialog', { name: surface });
        const space = surface === 'Draw on a grid';
        if (space) {
            await dialog.getByLabel('Anchor blocks').press('Enter');
        }
        const plane = dialog.getByLabel(space ? 'Depth blocks' : 'Front blocks');
        const size = () =>
            plane.evaluate((canvas: HTMLCanvasElement) => {
                const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
                let painted = 0;
                for (let i = 3; i < rgba.length; i += 4) {
                    if (rgba[i]) {
                        painted++;
                    }
                }
                return painted;
            });
        await expect.poll(size).toBeGreaterThan(0);
        const original = await size();
        const expand = button(page, 'Enlarge plane');
        await expand.click({ timeout: 1500 });
        await expect.poll(size).toBeGreaterThan(original * 1.2);
        await picture(page, space ? 'depth-enlarged' : 'front-enlarged');
        await button(page, 'Show preview').click();
        await expect.poll(size).toBe(original);
        await button(page, 'Cancel').click();
    });
}

test('two friends with same-named homes still get distinct place labels', async ({ page }) => {
    await meet(page, 'Pebble');
    await prepareSecondFriend(page);
    for (const name of ['Meet companion', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    const homes = page.getByRole('img', { name: /Home in .*Fjordfall/ });
    await expect(homes).toHaveCount(2, { timeout: 2000 });
    const names = await homes.evaluateAll((images) => images.map((image) => image.getAttribute('aria-label')));
    expect(new Set(names).size).toBe(2);
});

test('see the layer thickness and offset change before drawing on it', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'More tools', 'Layers', 'Add layer']) {
        await button(page, name).click();
    }
    await page.getByRole('combobox', { name: 'Layer depth', exact: true }).selectOption('2');
    await page.getByLabel('Extrude from').selectOption('Back');
    await page.getByLabel('Layer offset').selectOption('1');
    const profile = page.getByRole('img', { name: 'Side view · blocks 2 to 3 of 6' });
    await expect(profile).toBeVisible({ timeout: 1500 });
    await page.getByLabel('Extrude from').selectOption('Front');
    await expect(page.getByRole('img', { name: 'Side view · blocks 4 to 5 of 6' })).toBeVisible();
    await picture(page, 'layer-profile');
});
