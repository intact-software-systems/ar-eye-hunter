import { expect, test, type Page } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function arrive(page: Page) {
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Step ashore in new Archipelago'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'Play menu').click();
}

test('Skim greets the player and can be quieted for this island alone', async ({ page }) => {
    await page.goto('/');
    await arrive(page);
    await expect(button(page, 'Hide residents')).toBeEnabled({ timeout: 3000 });
    await button(page, 'Close').click();
    await button(page, 'Make friends').click();
    const dialog = page.getByRole('dialog', { name: 'First friend' });
    const greeting = dialog.getByText(/I’m Skim/);
    await expect(greeting).toBeInViewport({ ratio: 1 });
    await picture(page, 'hello-skim');
    await page.setViewportSize({ width: 568, height: 320 });
    await picture(page, 'landscape-choices');
    for (const name of ['Quiet world', 'Come with me', 'Stay here']) {
        await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 2500 });
    }
    await button(page, 'Quiet world').click();
    await expect(greeting).toBeHidden();
    await button(page, 'Back').click();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Show residents')).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    await expect(page.getByRole('checkbox', { name: 'Meet residents' })).toBeChecked();
});

test('a quiet device starts the shore without Skim and can restore residents', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    const meet = page.getByRole('checkbox', { name: 'Meet residents' });
    await meet.uncheck();
    await expect(meet).toBeEnabled();
    await page.keyboard.press('Escape');
    await arrive(page);
    const show = button(page, 'Show residents');
    await expect(show).toBeEnabled({ timeout: 3000 });
    await button(page, 'Close').click();
    await button(page, 'Make friends').click();
    await expect(button(page, 'Come with me')).toBeVisible();
    await expect(page.getByText(/Skim/)).toBeHidden();
    await button(page, 'Back').click();
    await button(page, 'Play menu').click();
    await show.click();
    await button(page, 'Close').click();
    await button(page, 'Make friends').click();
    await expect(page.getByText(/I’m Skim/)).toBeVisible();
});
