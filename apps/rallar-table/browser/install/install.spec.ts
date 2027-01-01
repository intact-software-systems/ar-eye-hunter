import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { checkersTitle } from '../players.ts';

async function finishComputerGame(page: Page) {
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save as an app' })).toBeHidden();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
}

test('the steps to save the app are keyboard accessible at the end of a game, without covering Rematch', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await finishComputerGame(page);
    const offer = page.getByRole('button', { name: 'Save as an app' });
    await offer.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Save Rallar Table as an app' });
    await expect(dialog.getByText('Add to Home Screen')).toBeVisible();
    // On a phone the panel around the button writes in the colour of the dialog's background.
    await expect(dialog.getByText('Add to Home Screen')).toHaveCSS('color', 'rgb(8, 47, 33)');
    await expect(dialog).toContainText(/saved from Safari starts fresh/);
    await expect(dialog.getByRole('button', { name: 'Install app' })).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Continue in browser' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(offer).toBeFocused();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
    await expect(offer).toBeHidden();
});

test('a saved app does not offer to be saved', async ({ page }) => {
    await page.addInitScript(() => {
        const nativeMatch = window.matchMedia.bind(window);
        window.matchMedia = (query) => nativeMatch(query === '(display-mode: standalone)' ? 'all' : query);
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save as an app' })).toBeHidden();
    await finishComputerGame(page);
    await expect(page.getByRole('button', { name: 'Rematch' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save as an app' })).toBeHidden();
});

test('the browser prompt waits until the player asks for it, and is asked once', async ({ page }) => {
    await page.goto('/');
    const offer = page.getByRole('button', { name: 'Save as an app' });
    await expect(offer).toBeVisible();
    await page.evaluate(() => {
        window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
            async prompt() {
                document.body.dataset.prompted = 'yes';
                return { outcome: 'dismissed', platform: 'web' };
            }
        }));
    });
    await finishComputerGame(page);
    await offer.click();
    const dialog = page.getByRole('dialog', { name: 'Save Rallar Table as an app' });
    await expect(dialog.getByText('Add to Home Screen')).toBeHidden();
    const body = page.locator('body');
    await expect(body).not.toHaveAttribute('data-prompted');
    await dialog.getByRole('button', { name: 'Install app' }).click();
    await expect(body).toHaveAttribute('data-prompted', 'yes');
    await expect(dialog).toBeHidden();

    await offer.click();
    await expect(dialog.getByText('Add to Home Screen')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(dialog).toBeHidden();
    await expect(offer).toBeHidden();
});
