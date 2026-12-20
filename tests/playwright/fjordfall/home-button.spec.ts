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

async function launchTrout(page: Page, movement: string) {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', movement]) {
        await button(page, action).click();
    }
}

for (const [movement, steering] of [['Fly now', 'Ascend'], ['Swim now', 'Dive'], ['Drive now', 'Gas']]) {
    test('Continue restores steering after ' + movement, async ({ page }) => {
        await launchTrout(page, movement);
        const control = button(page, steering);
        await expect(control).toBeVisible();
        await goHome(page);
        await expect(control).toBeVisible();
    });
}

test('choosing the saved world for a fresh visit starts on shore', async ({ page }) => {
    await launchTrout(page, 'Swim now');
    await expect(button(page, 'Dive')).toBeVisible();
    for (const action of ['Home screen', 'Choose world', 'My worlds']) {
        await button(page, action).click();
    }
    // Software rendering can hold the click through the first frame of the loaded world.
    await button(page, 'Archipelago · 1 object').click({ timeout: 45000 });
    await expect(button(page, 'Become fish')).toBeVisible();
    await expect(button(page, 'Dive')).toBeHidden();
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
    for (const name of ['Try the trout', 'Make 3D', 'Try it']) {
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
