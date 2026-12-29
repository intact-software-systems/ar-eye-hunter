import { expect, test } from '@playwright/test';

import { button, changePlaySpeed } from './studio-controls.ts';

for (const movement of ['Ground', 'Fly', 'Swim', 'Visiting']) {
    test('open care from the visible ' + movement + ' trout and return to the paw', async ({ page, hasTouch }) => {
        await page.setViewportSize({ width: 480, height: 320 });
        await page.goto('/');
        for (
            const name of [
                'Start drawing',
                'Ideas',
                'Use starter',
                'Make 3D',
                'Bring to life',
                'Make a friend',
                movement === 'Visiting' ? 'Ground' : movement,
                ...(movement === 'Swim' ? ['Archipelago', 'Meet companion'] : ['Here · Fjordfall'])
            ]
        ) {
            await button(page, name).click();
        }
        if (movement === 'Visiting') {
            for (const name of ['Edit world', 'Worlds', 'New world', 'Ideas', 'Use starter', 'Enter world']) {
                await button(page, name).click();
            }
        }
        const paw = button(page, 'My companion');
        await expect(paw).toBeVisible();
        const care = page.getByRole('dialog', { name: 'My companion' });
        // Use the settled trout silhouette in the starting camera, including its higher position on arrival.
        await page.waitForTimeout(1300);
        const [x, y] = movement === 'Visiting' ? [233, 141] : movement === 'Fly' ? [251, 80] : [230, 160];
        if (movement === 'Ground') {
            await page.mouse.click(x, y, { button: 'right' });
            await expect(care).toBeHidden();
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 38, y + 28, { steps: 4 });
            await page.mouse.move(x, y, { steps: 4 });
            await page.mouse.up();
            await expect(care).toBeHidden();
            for (const interruption of ['pointercancel', 'pointerdown']) {
                await page.mouse.down();
                await page.evaluate(({ x, y, interruption }) => {
                    const target = interruption === 'pointercancel' ? document.elementFromPoint(x, y) : document.body;
                    target?.dispatchEvent(
                        new PointerEvent(interruption, {
                            bubbles: true,
                            pointerType: 'touch',
                            pointerId: 2,
                            isPrimary: false
                        })
                    );
                }, { x, y, interruption });
                await page.mouse.up();
                await expect(care).toBeHidden();
            }
            await changePlaySpeed(page, '0');
            await expect(paw).toBeHidden();
            await page.mouse.click(120, 64);
            await expect(care).toBeHidden();
            await button(page, 'Resume').click();
        }
        if (hasTouch) {
            await page.touchscreen.tap(x, y);
        }
        else {
            await page.mouse.click(x, y);
        }
        await expect(care).toBeVisible({ timeout: 3000 });
        for (const name of ['Play', 'Tricks', 'Decorate house']) {
            await expect(button(page, name)).toBeVisible({ timeout: 2000 });
        }
        if (movement === 'Visiting') {
            await expect(care).toContainText('Visiting');
        }
        await button(page, 'Tricks').click();
        await expect(page.getByLabel('Trick name')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(button(page, 'Tricks')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(paw).toBeFocused();
    });
}
