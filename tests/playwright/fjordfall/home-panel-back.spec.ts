import { expect, test } from '@playwright/test';

import { openPreviousDocument } from './open-previous-document.ts';
import { button } from './studio-controls.ts';

const home = '/?trial=panels';

test('browser Back ends a trial at its caller and keeps the next Back available', async ({ page }) => {
    await openPreviousDocument(page);
    await page.goto(home);
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Test as is']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Restart')).toBeVisible();
    await page.goBack();
    await expect(button(page, 'Test as is')).toBeVisible();
    await expect(page).toHaveURL(home + '#studio');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Home screen').click();
    const library = button(page, 'My library');
    await library.click();
    const trial = button(page, 'Try a copy');
    await trial.press('Enter');
    await expect(button(page, 'Restart')).toBeVisible();
    await page.goBack();
    await expect(trial).toBeFocused();
    await expect(button(page, 'Edit autosaved copy')).toBeEnabled();
    await expect(page).toHaveURL(home);
    await page.goBack();
    await expect(library).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL('/?prior');
});

for (const name of ['My library', 'My explorer', 'Play together', 'Settings', 'Choose world']) {
    test('Back closes ' + name + ' before leaving Home', async ({ page }) => {
        await openPreviousDocument(page);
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
    await openPreviousDocument(page);
    await page.goto(home);
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version'
        ]
    ) {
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
    await openPreviousDocument(page);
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
    await openPreviousDocument(page);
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
