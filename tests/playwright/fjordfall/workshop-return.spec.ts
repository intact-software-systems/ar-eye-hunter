import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function reopenFoldedShape(page: Page) {
    const shape = button(page, 'Shape');
    await expect(shape).toHaveAttribute('aria-pressed', 'true');
    await expect(shape).toHaveAttribute('aria-expanded', 'false');
    const touch = button(page, 'Shape by touch');
    await expect(button(page, 'Sculpt')).toBeVisible();
    await shape.click();
    await button(page, 'Edit details').click();
    await expect(touch).toBeVisible();
}

test('Continue restores the open Shape tray after cancelling a touch preview', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const touch = button(page, 'Shape by touch');
    await expect(button(page, 'Sculpt')).toBeVisible();
    for (const name of ['Shape', 'Edit details', 'Shape by touch', 'Cancel']) {
        await button(page, name).click();
    }
    await expect(touch).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
    const details = button(page, 'Edit details');
    await expect(details).toBeInViewport({ timeout: 3000 });
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await details.click();
    await expect(touch).toBeVisible();
    await picture(page, 'resumed-shape');
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Shape')).toHaveAttribute('aria-expanded', 'false');
    await expect(button(page, 'Sculpt')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
    await reopenFoldedShape(page);
});

test('Continue keeps the selected panel and tray size only for the current workshop visit', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Powers', 'Expand tools', 'Home screen', 'Continue']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Abilities')).toBeVisible({ timeout: 3000 });
    await expect(button(page, 'Shrink tools')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'Make 3D').click();
    await reopenFoldedShape(page);
});

test('opening the recent project starts with a folded tray', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape', 'Home screen']) {
        await button(page, name).click();
    }
    const reset = button(page, 'Open Fjordfall');
    await expect(reset).toHaveAccessibleDescription('Fold tools');
    await reset.click();
    await reopenFoldedShape(page);
});
