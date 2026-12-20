import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

const home = '/?trial=panels';

for (const name of ['My library', 'My explorer', 'Play together', 'Settings', 'Choose world']) {
    test('Back closes ' + name + ' before leaving Home', async ({ page }) => {
        await page.goto('/?prior');
        await page.goto(home);
        const launcher = button(page, name);
        await launcher.click();
        await expect(page.getByRole('dialog', { name })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(home);
        await expect(launcher).toBeFocused();
        await page.goBack();
        await expect(page).toHaveURL('/?prior');
    });
}

test('Back leaves the gallery before the library and reuses the editor entry', async ({ page }) => {
    await page.goto('/?prior');
    await page.goto(home);
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Home screen', 'My library', 'Keep as version']) {
        await button(page, name).click();
    }
    const gallery = button(page, 'Living gallery');
    await gallery.click();
    await page.goBack();
    await expect(gallery).toBeFocused();
    await expect(page).toHaveURL(home);
    await page.goBack();
    await expect(button(page, 'My library')).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
});

test('closing panels explicitly leaves no extra Back steps', async ({ page }) => {
    await page.goto('/?prior');
    await page.goto(home);
    for (const name of ['My library', 'Settings', 'My library']) {
        await button(page, name).click();
        await button(page, 'Close').click();
        await expect(button(page, name)).toBeFocused();
    }
    for (const name of ['Choose world', 'Worlds', 'Design your world', 'Close']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Choose world')).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
});

test('Escape after reopening a Home panel leaves Back free to leave', async ({ page }) => {
    await page.goto('/?prior');
    await page.goto(home);
    const library = button(page, 'My library');
    for (const action of ['Close', 'Escape', 'Close', 'Escape']) {
        await library.click();
        if (action === 'Close') {
            await button(page, 'Close').click();
        }
        else {
            await page.keyboard.press('Escape');
        }
        await expect(library).toBeFocused();
    }
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
});
