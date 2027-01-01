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
    const steps = dialog.getByText('tap Share');
    await expect(steps).toBeVisible();
    await expect(steps).not.toContainText('Safari');
    await expect(steps).toContainText('Add to Dock');
    // On a phone the panel around the button writes in the colour of the dialog's background.
    await expect(steps).toHaveCSS('color', 'rgb(8, 47, 33)');
    await expect(dialog).toContainText(
        'On iPhone, iPad or Safari on a Mac, the saved app starts fresh, without your seats'
    );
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

test('a saved app keeps its page clear of the notch and the edges of the display', async ({ page }) => {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, right: 21, bottom: 34, left: 22 } });
    await page.goto('/');
    await expect(page.locator('body')).toHaveCSS('padding', '47px 21px 34px 22px');
});

test('the page survives a hot update of its entry, which runs it again', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await page.evaluate(async (entry) => {
        await import(entry);
    }, '/src/main.tsx?t=1');
    await expect(page.getByRole('button', { name: 'Save as an app' })).toBeVisible();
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
    await expect(dialog.getByText('tap Share')).toBeHidden();
    const body = page.locator('body');
    await expect(body).not.toHaveAttribute('data-prompted');
    await dialog.getByRole('button', { name: 'Install app' }).click();
    await expect(body).toHaveAttribute('data-prompted', 'yes');
    await expect(dialog).toBeHidden();

    await offer.click();
    await expect(dialog.getByText('tap Share')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(dialog).toBeHidden();
    await expect(offer).toBeHidden();
});
