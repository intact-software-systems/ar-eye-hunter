import { expect, test } from '@playwright/test';
import { button, loseGraphicsContext, picture } from './studio-controls.ts';

test('open the lagoon and start a sketch or continue without replacing it', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Fjordfall' })).toBeVisible();
    await expect(button(page, 'Start drawing')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Choose world')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Play together')).toBeVisible();
    await expect(button(page, 'My library')).toBeVisible();
    await expect(button(page, 'Settings')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Fjordfall lagoon' })).toHaveJSProperty('complete', true);
    await picture(page, 'home');
    await button(page, 'Start drawing').click();
    await button(page, 'Try the trout').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Continue')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Continue')).toBeVisible();
    await picture(page, 'returning');
    await button(page, 'Continue').click();
    await expect(button(page, 'Clear')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Clear')).toBeVisible();
});

test('explore a demo without writing a project', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    await expect(button(page, 'Back home')).toBeVisible();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await button(page, 'Back home').click();
    await page.reload();
    await expect(button(page, 'Start drawing')).toBeVisible();
    await expect(button(page, 'Continue')).toHaveCount(0);
});

test('choose an island world before creating and see the project on Home', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await expect(button(page, 'Open Archipelago')).toBeVisible();
    await button(page, 'Open Archipelago').click();
    await expect(button(page, 'Worlds')).toContainText('Archipelago');
});

test('opens the library, multiplayer form and settings without requiring a login', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My library').click();
    await expect(page.getByText('Versions stay in this browser.', { exact: false })).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Play together').click();
    await expect(page.getByLabel('Room code')).toBeVisible();
    await button(page, 'Close').click();
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await button(page, 'Worlds').click();
    await expect(page.getByLabel('Graphics quality')).toHaveValue('Low');
});

test('lagoon shortcuts remain usable with motion disabled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const fish = button(page, 'Meet the trout');
    await expect(fish).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Explore the islands')).toBeInViewport({ ratio: 1 });
    await expect(fish.locator('svg')).toHaveCSS('animation-name', 'none');
    await fish.click();
    await expect(button(page, 'Edit fish')).toHaveCount(0);
    await button(page, 'Back home').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(fish.locator('svg')).not.toHaveCSS('animation-name', 'none');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await expect(fish.locator('svg')).toHaveCSS('animation-name', 'none');
    await button(page, 'Explore the islands').click();
    await expect(button(page, 'Archipelago')).toBeVisible();
});

test('a short landscape screen keeps actions reachable with keyboard and high contrast', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/');
    await expect(button(page, 'Explore lagoon')).toBeInViewport({ ratio: 1 });
    const choice = button(page, 'Choose world');
    await choice.focus();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Archipelago')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(choice).toBeFocused();
});

test('graphics loss in the demo still lets a player leave and resume drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await page.locator('canvas').evaluate(loseGraphicsContext);
    await expect(page.getByText(/Graphics paused/)).toBeVisible();
    await button(page, 'Back home').click();
    await button(page, 'Start drawing').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
});

test('distinguish two projects made from the same landscape', async ({ page }) => {
    await page.goto('/');
    for (let count = 0; count < 2; count++) {
        await button(page, 'Choose world').click();
        await button(page, 'Archipelago').click();
        await button(page, 'Worlds').click();
        await button(page, 'Home').click();
    }
    await expect(button(page, 'Open Archipelago 2')).toBeVisible();
    await button(page, 'Open Archipelago').click();
    await expect(button(page, 'Worlds')).toContainText('Archipelago');
    await expect(button(page, 'Worlds')).not.toContainText('2');
});

test('compare illustrated landscapes before starting and recognise a saved world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    const dialog = page.getByRole('dialog');
    const pictures = dialog.getByRole('img');
    await expect(pictures).toHaveCount(7);
    const images = await pictures.evaluateAll((nodes) =>
        nodes.map((node) => node instanceof HTMLCanvasElement ? node.toDataURL() : '')
    );
    expect(new Set(images).size).toBe(7);
    await picture(page, 'landscapes');
    await button(page, 'Archipelago').click();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await button(page, 'Choose world').click();
    const saved = button(page, 'Archipelago · 0 objects');
    await expect(saved.getByRole('img')).toBeVisible();
    await saved.click();
    await expect(button(page, 'Try the trout')).toBeVisible();
});
