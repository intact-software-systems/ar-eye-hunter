import { expect, test } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

test('the shore invitation stays clear of the drawing and play controls after a hop', async ({ page }) => {
    await meet(page, 'Pebble');
    for (const action of ['Close', 'Edit world', 'Worlds', 'New world', 'Ideas', 'Use starter']) {
        await button(page, action).click();
    }
    await page.setViewportSize({ width: 568, height: 320 });
    for (const action of ['Make 3D', 'Play in world', 'Step ashore in new Archipelago', 'Make it hop']) {
        await button(page, action).click();
    }
    await expect(page.getByText('Hop! 1')).toBeVisible();
    const edit = (await button(page, 'Edit world').boundingBox())!;
    const hop = (await button(page, 'Make it hop').boundingBox())!;
    expect(hop.y + hop.height).toBeLessThanOrEqual(edit.y + edit.height);

    for (const [width, height] of [[568, 320], [320, 568]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'shore-' + width);
        const names = [
            'Play menu',
            'Edit world',
            'Quick build',
            'Map',
            'My companion',
            'Make it hop',
            'Make friends',
            'Dismiss hop'
        ];
        const targets = [];
        for (const name of names) {
            const control = button(page, name);
            await expect(control).toBeInViewport({ ratio: 1 });
            const box = (await control.boundingBox())!;
            expect(box.width, name).toBeGreaterThanOrEqual(44);
            expect(box.height, name).toBeGreaterThanOrEqual(44);
            for (const other of targets) {
                const separate = box.x >= other.right || box.y >= other.bottom ||
                    box.x + box.width <= other.x || box.y + box.height <= other.y;
                expect(separate, name + ' overlaps ' + other.name).toBe(true);
            }
            targets.push({ name, ...box, right: box.x + box.width, bottom: box.y + box.height });
        }
    }
    await button(page, 'Make friends').click();
    await expect(button(page, 'Come with me')).toBeInViewport();
    await button(page, 'Back').click();
    await button(page, 'Dismiss hop').click();
    await expect(button(page, 'Make friends')).toBeHidden();
});
