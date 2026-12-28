import { expect, test } from '@playwright/test';

import { checkersTitle } from '../players.ts';

test('installation uses a standalone, invitation-free launch and decodable app icons', async ({ page }) => {
    await page.goto('/');
    const manifest = await page.locator('link[rel="manifest"]').evaluate(async (link: HTMLLinkElement) => {
        const response = await fetch(link.href);
        const descriptor = await response.json();
        const icons = [];
        for (const icon of descriptor.icons) {
            const image = new Image();
            image.src = new URL(icon.src, link.href).href;
            await image.decode();
            icons.push({
                size: image.naturalWidth + 'x' + image.naturalHeight,
                purposes: (icon.purpose ?? 'any').split(' ')
            });
        }
        return { ...descriptor, icons };
    });
    expect(manifest).toMatchObject({
        name: 'Rallar Table',
        scope: '/',
        start_url: '/',
        display: 'standalone',
        icons: expect.arrayContaining([
            { size: '192x192', purposes: expect.arrayContaining(['any']) },
            { size: '512x512', purposes: expect.arrayContaining(['maskable']) }
        ])
    });
    expect(
        await page.locator('link[rel="apple-touch-icon"]').evaluate(async (link: HTMLLinkElement) => {
            const image = new Image();
            image.src = link.href;
            await image.decode();
            return [image.naturalWidth, image.naturalHeight];
        })
    ).toEqual([180, 180]);
});

test('manual installation is keyboard accessible and standalone launches omit the prompt', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const install = page.getByRole('button', { name: 'Install Rallar Table' });
    await install.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Install Rallar Table' });
    await expect(dialog).toContainText(/Add to Home Screen/i);
    await expect(dialog.getByRole('button', { name: 'Continue in browser' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(install).toBeFocused();

    await page.addInitScript(() => {
        const nativeMatch = window.matchMedia.bind(window);
        window.matchMedia = (query) => nativeMatch(query === '(display-mode: standalone)' ? 'all' : query);
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(install).toBeHidden();
});

test('the install prompt remains available after visiting game setup until the player explicitly uses it', async ({ page }) => {
    await page.goto('/');
    const install = page.getByRole('button', { name: 'Install Rallar Table' });
    await expect(install).toBeVisible();
    await page.evaluate(() => {
        const choice = { outcome: 'dismissed', platform: 'web' };
        const request = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
            userChoice: Promise.resolve(choice),
            async prompt() {
                document.body.dataset.prompted = 'yes';
                return choice;
            }
        });
        window.dispatchEvent(request);
    });
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Game library' }).click();
    await install.click();
    const body = page.locator('body');
    await expect(body).not.toHaveAttribute('data-prompted');
    await page.getByRole('button', { name: 'Install app' }).click();
    await expect(body).toHaveAttribute('data-prompted', 'yes');
    await expect(page.getByRole('button', { name: 'Install app' })).toBeHidden();
    await page.getByRole('button', { name: 'Continue in browser' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(install).toBeHidden();
});
