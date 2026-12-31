import { expect, test } from '@playwright/test';
import { button, picture, place } from './studio-controls.ts';

test('connect a controller during play, fly and return to keyboard after disconnect', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'getGamepads', {
            value: () => {
                const state = document.body?.dataset.controller;
                if (!state) {
                    return [null];
                }
                const buttons = Array.from(
                    { length: 17 },
                    (_, i) => ({ pressed: state === 'up' && i === 5, value: 0 })
                );
                return [null, { connected: true, mapping: 'standard', index: 1, axes: [0, 0, 0, 0], buttons }];
            }
        });
    });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Enter world').click();
    const show = button(page, 'Show controls');
    await button(page, 'Free flight').click();
    if (await show.isVisible()) {
        await show.click();
    }
    const hint = page.getByRole('note', { name: 'Movement controls' });
    const pad = (value: string) =>
        page.evaluate((state) => {
            document.body.dataset.controller = state;
        }, value);
    await pad('idle');
    await expect(hint).toContainText('Right stick', { timeout: 2000 });
    await expect(hint).toContainText('RB rise');
    await pad('up');
    const height = page.getByLabel('Flight height');
    await expect(height).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await pad('idle');
    await picture(page, 'controller-flight');
    await pad('');
    await expect(hint).not.toContainText('Right stick');
    await page.keyboard.down('q');
    await expect(height).toHaveText(/^[0-3] m$/);
    await page.keyboard.up('q');
});

test('fish steering hints match the fixed follow camera', async ({ page }) => {
    await page.addInitScript(() =>
        Object.defineProperty(navigator, 'getGamepads', {
            value: () => [{ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: [] }]
        })
    );
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Become fish'
        ]
    ) {
        await button(page, name).click();
    }
    const show = button(page, 'Show controls');
    if (await show.isVisible()) {
        await show.click();
    }
    const hint = page.getByRole('note', { name: 'Movement controls' });
    await expect(hint).toContainText('Left stick swim and turn', { timeout: 1500 });
    await expect(hint).not.toContainText('Right stick look');
});
