import { expect, test, type Page } from '@playwright/test';
import { button, drawBoot, picture } from './studio-controls.ts';

async function build(page: Page) {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Bring to life',
            'Companion',
            'Fjordfall · 0 objects',
            'Meet companion',
            'My companion',
            'Build home'
        ]
    ) {
        await button(page, name).click();
    }
}

test('build a home for my boot, send it home and remember the roof after reload', async ({ page }) => {
    await build(page);
    await expect(page.getByLabel('Home preview')).toBeVisible();
    await button(page, 'Round').click();
    await button(page, 'Lagoon').click();
    await picture(page, 'build');
    await button(page, 'Save home').click();
    await expect(button(page, 'Edit home')).toBeEnabled();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await button(page, 'Close').click();
    await picture(page, 'rest');
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Edit home']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Lagoon')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Flat').click();
    await button(page, 'Cancel').click();
    await button(page, 'Edit home').click();
    await expect(button(page, 'Round')).toHaveAttribute('aria-pressed', 'true');
});
