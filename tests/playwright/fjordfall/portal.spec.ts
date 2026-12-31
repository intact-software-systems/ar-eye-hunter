import { expect, test } from '@playwright/test';

import {
    button,
    drawInQuickWorld,
    picture,
    place
} from './studio-controls.ts';
import { visibleTrout } from './visible-trout.ts';

test('connect a creation to a saved island, travel from Play and return', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Worlds').click();
    await button(page, 'New world').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const portal = page.getByLabel('World portal');
    await portal.selectOption({ label: 'Archipelago' }, { timeout: 2500 });
    await expect(page.getByText('Face this creation in Play and choose Travel to Archipelago.')).toBeVisible();
    await expect.soft(page.getByText('Face this creation in Play and choose Travel to Archipelago.')).toBeInViewport({
        ratio: .98,
        timeout: 800
    });
    await picture(page, 'portal-link');
    const fits = await portal.evaluate((element: HTMLSelectElement) => {
        const context = document.createElement('canvas').getContext('2d')!;
        const style = getComputedStyle(element);
        context.font = style.font;
        const width = context.measureText(element.selectedOptions[0].text).width;
        return width + parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd) + 20 <=
            element.clientWidth;
    });
    expect(fits).toBe(true);
    await button(page, 'Enter world').click();
    const travel = button(page, 'Travel to Archipelago');
    await expect(travel).toBeInViewport({ ratio: .98 });
    await picture(page, 'portal-travel');
    await expect.poll(() => visibleTrout(page)).toBe(1);
    await button(page, 'Map').click();
    await button(page, 'Mark here').click();
    await page.getByLabel('Pin name').fill('Private cove');
    await button(page, 'Save pin').click();
    await expect(page.getByLabel('Landmark')).toContainText('★ Private cove');
    await page.getByLabel('Landmark').selectOption({ label: 'Bridge' });
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toContainText('Bridge');
    await travel.click();
    await expect(button(page, 'Back to Fjordfall')).toBeInViewport({ ratio: .98 });
    await expect(page.getByLabel('Waypoint directions')).toHaveCount(0, { timeout: 1200 });
    await button(page, 'Map').click();
    await expect(button(page, 'Mark here')).toBeEnabled();
    await expect(page.getByLabel('Landmark')).not.toContainText('Private cove');
    await button(page, 'Back').click();
    await button(page, 'Back to Fjordfall').click();
    await expect(travel).toBeVisible();
    await page.keyboard.press('t');
    await expect(button(page, 'Back to Fjordfall')).toBeVisible({ timeout: 7500 });
    await page.keyboard.press('t');
    await expect(travel).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Worlds')).toContainText('Fjordfall');
    await portal.selectOption('');
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(travel).toHaveCount(0);
    await expect(button(page, 'Back to Archipelago')).toHaveCount(0);
});

test('distinguishes portal destinations with matching world names', async ({ page }) => {
    await page.goto('/#studio');
    for (let n = 0; n < 2; n++) {
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Worlds').click();
        await button(page, 'New world').click();
    }
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    const portal = page.getByLabel('World portal');
    await expect(portal.locator('option')).toHaveCount(3);
    const labels = await portal.locator('option').allTextContents();
    expect(new Set(labels).size).toBe(3);
    await portal.selectOption({ index: 2 });
    await button(page, 'Enter world').click();
    await expect(button(page, 'Travel to ' + labels[2])).toBeVisible();
});
