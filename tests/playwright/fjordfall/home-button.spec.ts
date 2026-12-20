import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, loseGraphicsContext } from './studio-controls.ts';

async function goHome(page: Page) {
    const home = button(page, 'Home screen');
    await expect(home).toBeInViewport({ ratio: 1, timeout: 5000 });
    const bounds = await home.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await home.click();
    await expect(page).toHaveURL('/');
    await expect(button(page, 'Continue')).toBeVisible();
    await button(page, 'Continue').click();
}

test('Home returns directly from each editor and keeps the drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Try the trout').click();
    await goHome(page);
    await button(page, 'Make 3D').click();
    await goHome(page);
    await button(page, 'Place in world').click();
    await goHome(page);
    await expect(button(page, 'Place')).toBeVisible();
});

test('Home returns directly from Play and Continue reopens Play', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Try the trout').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await goHome(page);
    await expect(button(page, 'Edit world')).toBeVisible();
});

test('Home leaves room for Enter world beside camera tools on a landscape phone', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Edit tools')).toBeVisible();
    await button(page, 'Enter world').click({ timeout: 5000 });
    await expect(button(page, 'Play menu')).toBeVisible();
    await goHome(page);
});

test('Home ends a private trial and Continue restores the draft', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'More tools', 'Try it']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Restart')).toBeVisible();
    await goHome(page);
    await expect(button(page, 'Place in world')).toBeVisible();
});

test('Home remains usable if graphics fail during Play', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Play menu')).toBeVisible();
    await page.locator('canvas').evaluate(loseGraphicsContext);
    await expect(button(page, 'Retry graphics')).toBeVisible();
    await button(page, 'Home screen').click();
    await expect(button(page, 'Continue')).toBeVisible();
});

test('a compact workshop keeps Home and the name field touch sized', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 320 });
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    const name = page.getByRole('textbox', { name: 'Object name' });
    await expect(name).toBeVisible();
    expect((await name.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    await button(page, 'Camera').click();
    await button(page, 'Done').click();
    await goHome(page);
});
