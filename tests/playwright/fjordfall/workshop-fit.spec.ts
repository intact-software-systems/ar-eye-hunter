import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test.use({ hasTouch: true, serviceWorkers: 'block' });

async function fits(control: Locator) {
    await expect(control).toBeInViewport({ ratio: 0.99 });
    const size = await control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return {
            touchable: box.width >= 44 && box.height >= 44,
            readable: element instanceof HTMLInputElement ||
                (element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1),
            reachable: element.contains(hit)
        };
    });
    expect.soft(size, control.toString()).toEqual({ touchable: true, readable: true, reachable: true });
}

for (const width of [480, 568]) {
    test('Paint keeps name, strokes and Try it available at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 320 });
        if (width === 568) {
            await page.route('**/*.css', async (route) => {
                const response = await route.fetch();
                const body = (await response.text())
                    .replaceAll(/env\(safe-area-inset-(left|right)\)/g, '40px')
                    .replaceAll('env(safe-area-inset-bottom)', '20px');
                await route.fulfill({ response, body });
            });
        }
        await page.goto('/');
        for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Paint']) {
            await button(page, action).tap();
        }
        await expect(button(page, 'Saved')).toBeVisible();
        await picture(page, 'paint-' + width);
        await fits(page.getByLabel('Object name', { exact: true }));
        for (const action of ['Rectangle', 'Try it', 'Bring into my world']) {
            await fits(button(page, action));
        }
    });
}

test('Larger text stays inside paper tools and Wake controls', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const action of ['Start drawing', 'Draw mine']) {
        await button(page, action).tap();
    }
    await page.getByLabel('Drawing canvas').tap();
    const saved = button(page, 'Saved');
    await expect(saved).toBeVisible();
    await picture(page, 'standard');
    await page.addStyleTag({ content: 'button {font-size:20px !important}' });
    for (const action of ['Home screen', 'Worlds', 'Saved', 'Enter world']) {
        await fits(button(page, action));
    }
    const lines = await saved.getByText('Saved').evaluate((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
    });
    expect.soft(lines).toBe(1);
    for (const action of ['Paper contrast', 'Pencil', 'Eraser', 'More tools', 'Wake up', 'Make 3D']) {
        await fits(button(page, action));
    }
    await picture(page, 'paper');
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'Wake up').tap();
    const chooser = button(page, 'Choose how to play');
    await expect(chooser).toBeVisible();
    const box = (await chooser.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(568);
    await chooser.scrollIntoViewIfNeeded();
    await picture(page, 'wake');
    await fits(button(page, 'Choose how to play'));
});

test('large text leaves the workshop categories, Back and placement reachable after rotating', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, action).tap();
    }
    const name = page.getByLabel('Object name', { exact: true });
    const drawing = 'A rainbow trout swimming through the north fjord';
    await name.fill(drawing);
    await name.blur();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.addStyleTag({ content: 'button, input {font-size:20px !important}' });
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 480, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'large-workshop-' + size.width);
        await fits(name);
        await expect(name).toHaveValue(drawing);
        for (
            const action of [
                'Home screen',
                'Saved',
                'Focus',
                'Camera',
                'Draw',
                'Create 3D',
                'Build',
                'Guide',
                'Try it',
                'Shape',
                'Paint',
                'Parts',
                'Powers',
                'Back one stage',
                'Place in world',
                'Change world · Fjordfall'
            ]
        ) {
            const control = button(page, action);
            await fits(control);
            const lines = await control.evaluate((element) => {
                const range = document.createRange();
                const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                let lineCount = 0;
                while (text.nextNode()) {
                    range.selectNodeContents(text.currentNode);
                    for (const rect of range.getClientRects()) {
                        const bottom = document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 2);
                        if (!element.contains(bottom)) {
                            return -1;
                        }
                        lineCount++;
                    }
                }
                return lineCount;
            });
            expect.soft(lines, action).toBeGreaterThan(0);
            if (action === 'Saved' || action === 'Change world · Fjordfall') {
                expect.soft(lines, action).toBeLessThanOrEqual(2);
            }
        }
        await button(page, 'Powers').tap();
        await expect(button(page, 'Abilities')).toBeVisible();
        await button(page, 'Back one stage').tap();
        await expect(button(page, 'Powers')).toHaveAttribute('aria-expanded', 'false');
    }
});
