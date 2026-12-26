import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

const sizes = [[320, 480], [320, 568], [390, 780], [480, 320], [512, 320], [568, 320], [844, 390]];
for (const [width, height] of sizes) {
    test(
        'keep selected Build actions aligned and the world clear at ' + width + 'x' + height,
        async ({ page }) => {
            await page.setViewportSize({ width, height });
            await page.goto('/#studio');
            for (const step of ['Try the trout', 'Make 3D', 'Place in world', 'Place', 'Build tools']) {
                await button(page, step).click();
            }

            for (const scale of [100, 125]) {
                await page.addStyleTag({ content: ':root { font-size: ' + scale + '% }' });
                const canvas = page.getByLabel('Fjordfall landscape');
                const heading = page.getByText('Walk, crawl or swim? Open Powers', { exact: true });
                const tray = page.getByRole('complementary');
                const working = (await tray.boundingBox())!;
                for (const step of ['Hide tools', 'Show tools', 'Expand tools', 'Shrink tools']) {
                    await button(page, step).click();
                    await expect(canvas).toBeInViewport({ ratio: 1 });
                    const world = (await canvas.boundingBox())!;
                    if (step === 'Hide tools') {
                        expect.soft(world.width * world.height / (width * height)).toBeGreaterThanOrEqual(.65);
                        for (const name of ['Powers', 'Show tools']) {
                            await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 1500 });
                        }
                    }
                    else {
                        await expect(heading).toBeVisible();
                        const current = (await tray.boundingBox())!;
                        if (step === 'Expand tools') {
                            expect.soft(current.width * current.height).toBeGreaterThan(working.width * working.height);
                        }
                        else {
                            expect.soft(current).toEqual(working);
                        }
                        const resize = step === 'Expand tools' ? 'Shrink tools' : 'Expand tools';
                        const hide = (await button(page, 'Hide tools').boundingBox())!;
                        for (const action of ['Repeat', 'Edit creation', resize]) {
                            const rect = (await button(page, action).boundingBox())!;
                            expect.soft(rect.y, action).toBe(hide.y);
                            expect.soft(rect.height, action).toBe(hide.height);
                        }
                    }
                    const controls = ['Powers', 'View', 'Focus', 'Zoom in', 'Zoom out', 'Enter world'];
                    if (step === 'Hide tools') {
                        controls.push('Show tools');
                    }
                    const targets = controls.map((name) => button(page, name));
                    targets.push(...await page.getByRole('navigation').getByRole('button').all());
                    for (const target of targets) {
                        const clear = await target.evaluate((node, world) => {
                            const rect = node.getBoundingClientRect();
                            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 &&
                                rect.bottom <= innerHeight &&
                                rect.width >= 44 && rect.height >= 44 &&
                                node.contains(
                                    document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
                                ) &&
                                (rect.bottom <= world.y || rect.top >= world.y + world.height ||
                                    rect.right <= world.x || rect.left >= world.x + world.width);
                        }, world);
                        expect.soft(clear, target.toString() + ' after ' + step + ' at ' + scale + '%').toBe(true);
                    }
                }
            }
        }
    );
}
