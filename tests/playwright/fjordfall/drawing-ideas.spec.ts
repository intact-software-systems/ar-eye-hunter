import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('turn a violet oval into a dragon and keep the original on its own layer', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #ab74ce').click();
    await button(page, 'Ellipse').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 10.5 * cell, y - 8.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 10.5 * cell, y + 8.5 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
    await picture(page, 'oval');
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    const magic = button(page, 'Make it magical');
    await expect(magic).toBeInViewport({ ratio: .99 });
    await magic.click();
    const ideas = page.getByRole('group', { name: 'Drawing ideas' });
    await expect(ideas.getByRole('button')).toHaveCount(10);
    const viewport = page.viewportSize()!;
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        const unreadable = await ideas.getByRole('button').evaluateAll((buttons) =>
            buttons.filter((item) => {
                const bounds = item.getBoundingClientRect();
                const thumbnail = item.querySelector('svg')!.getBoundingClientRect();
                if (
                    thumbnail.top < bounds.top || thumbnail.bottom > bounds.bottom || thumbnail.right > bounds.right ||
                    thumbnail.left < bounds.left
                ) {
                    return true;
                }
                const label = document.createRange();
                label.selectNodeContents(
                    Array.from(item.childNodes).find((child) => child.nodeType === Node.TEXT_NODE)!
                );
                return Array.from(label.getClientRects()).some((line) =>
                    line.top < bounds.top || line.bottom > bounds.bottom || line.left < bounds.left ||
                    line.right > bounds.right ||
                    (line.top < thumbnail.bottom && line.bottom > thumbnail.top &&
                        line.left < thumbnail.right && line.right > thumbnail.left)
                );
            }).map((item) => item.textContent)
        );
        expect(unreadable, 'Label fit at ' + size.width).toEqual([]);
    }
    await page.setViewportSize(viewport);
    await button(page, 'Submarine').click();
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.sketch).toEqual(original);
    await button(page, 'Close').click();
    await magic.click();
    await button(page, 'Dragon').click();
    await expect(button(page, 'Dragon')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'dragon-preview');
    await button(page, 'Keep idea').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Make 3D').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
    await picture(page, 'dragon-3d');
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await expect(button(page, 'Round thickness')).toBeVisible();
    await button(page, 'Round thickness').click();
    const depth = page.getByRole('slider', { name: /Depth limit/ });
    await expect(depth).toHaveValue('16');
    await button(page, 'Undo choice').click();
    await expect(depth).toHaveValue('6');
    await button(page, 'Round depth').click();
    await expect(depth).toHaveValue('16');
    await button(page, 'Use shape').click();
    for (const angle of ['Front', 'Top', 'Side', '3D']) {
        await button(page, 'Camera').click();
        await button(page, angle).click();
        await button(page, 'Done').click();
        await picture(page, 'rounded-dragon-' + angle);
    }
    const { world } = await worldFile(page);
    expect(world.sketch.layers).toHaveLength(2);
    const [oval, dragon] = world.sketch.layers!;
    expect(oval.grid).toEqual(original.grid);
    expect(dragon.name).toBe('Dragon');
    expect(dragon.grid.some(Boolean)).toBe(true);
    await button(page, 'Close').click();
    for (const name of ['Parts', 'Find pairs', 'Try flapping', 'Keep flight']) {
        await button(page, name).click();
    }
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await page.context().setOffline(true);
    await page.reload();
    const placed = (await worldFile(page)).world.objects[0].sketch;
    expect(placed.depth).toBe(16);
    expect(placed.grid).toEqual(world.sketch.grid);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const name of ['Close', 'Creation 1', 'Fly', 'Try Fly']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('r');
    await page.keyboard.down('w');
    await expect(page.getByRole('status', { name: 'Ability worked' })).toContainText('You lifted off!');
    await picture(page, 'dragon-aloft');
    await page.keyboard.up('r');
    await page.keyboard.up('w');
});
