import { expect, test } from '@playwright/test';

import {
    button,
    fillSquare,
    picture,
    place,
    placementPrecision
} from './studio-controls.ts';

test('start drawing from a walk, place a creation and return to the avatar', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    const quick = button(page, 'Quick build');
    await expect(quick).toBeVisible();
    await quick.click();
    await expect(page.getByRole('dialog', { name: 'Quick build' })).toContainText('Explore from Draw', {
        timeout: 1200
    });
    await picture(page, 'quick-build');
    await page.keyboard.press('Escape');
    await expect(quick).toBeFocused();
    await quick.click();
    await button(page, 'Draw a creation').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    await expect(page.getByRole('spinbutton', { name: 'Z', exact: true })).toHaveValue('6');
    await button(page, 'Place').click();
    await button(page, 'Resume play').click();
    await expect(quick).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Enter world')).toBeVisible();
});
test('start terrain work at the spot ahead and resume walking', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await expect(button(page, 'Quick build')).toBeVisible();
    await button(page, 'Quick build').click();
    await button(page, 'Edit terrain').click();
    await button(page, 'Create terrain').click();
    await page.getByText('Coordinates', { exact: true }).click();
    await expect(page.getByLabel('Terrain Z')).toHaveValue('6');
    await button(page, 'Apply brush').click();
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'Done').click();
    await button(page, 'Resume play').click();
    await expect(button(page, 'Quick build')).toBeVisible();
});

test('preview a library copy ahead, cancel and retry without losing the original', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Enter world').click();
    for (const action of ['Cancel', 'Place']) {
        await button(page, 'Quick build').click();
        await button(page, 'Place from library').click({ timeout: 2500 });
        await expect(page.getByRole('dialog', { name: 'Quick build' }).getByText('Creation 1', { exact: true }))
            .toBeVisible();
        await expect(page.getByText('Draft · 1 object', { exact: true })).toBeVisible({ timeout: 1500 });
        await picture(page, 'quick-library');
        await button(page, 'Place draft copy').click();
        await placementPrecision(page);
        const z = page.getByRole('spinbutton', { name: 'Z', exact: true });
        // Enter world starts beside the trout. A wider camera leaves an extra metre behind it.
        const { width, height } = page.viewportSize()!;
        await expect(z).toHaveValue(width > height ? '6.5' : '5.5');
        await z.fill('3');
        await button(page, action).click();
        if (action === 'Place') {
            await button(page, 'Build tools').click();
        }
        await expect(page.getByRole('heading', { name: action === 'Cancel' ? 'Objects · 1' : 'Objects · 2' }))
            .toBeAttached();
        await button(page, 'Resume play').click();
        await expect(button(page, 'Quick build')).toBeVisible();
    }
});
test('keep quick building reachable with movement hints on a narrow touch screen', async ({ page }) => {
    await page.goto('/#studio');
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Enter world').click();
    if (await button(page, 'Show controls').isVisible()) {
        await button(page, 'Show controls').click();
    }
    await expect(page.getByRole('note', { name: 'Movement controls' })).toBeVisible();
    await button(page, 'Quick build').click({ timeout: 1500 });
    await expect(page.getByRole('dialog', { name: 'Quick build' })).toBeVisible();
});

test('preview a clear village spot before the first placement and respect later adjustments', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const label of ['Choose world', 'Little Fjord Village', 'Quick build', 'Draw a creation', 'Draw mine']) {
        await button(page, label).click();
    }
    await fillSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await expect(button(page, 'Place')).toBeEnabled({ timeout: 2000 });
    await placementPrecision(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    const z = page.getByRole('spinbutton', { name: 'Z', exact: true });
    await x.fill('0');
    await z.fill('6');
    await expect(button(page, 'Place')).toBeDisabled();
    await expect(z).toHaveValue('6');
    await button(page, 'Land').click();
    await expect(button(page, 'Place')).toBeEnabled();
});
