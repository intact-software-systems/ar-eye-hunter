import { expect, test, type Page } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

async function meet(page: Page) {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Make a friend']) {
        await button(page, name).click();
    }
    await page.getByLabel('Companion name').fill('Pebble');
    for (const name of ['Fjordfall · 0 objects', 'Meet companion', 'My companion', 'Personality']) {
        await button(page, name).click();
    }
}

test('greet, pet and high five a playful drawing, then remember a favourite after rest', async ({ page }) => {
    await meet(page);
    await button(page, 'Playful').click();
    await button(page, 'Greet').click();
    const menu = page.getByRole('dialog');
    await expect(menu).toContainText('Pebble bounces hello');
    await button(page, 'Pet').click();
    await expect(menu).toContainText('Pebble wiggles');
    await button(page, 'Play').click();
    await picture(page, 'invite');
    await expect(button(page, 'High five')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Play')).toBeFocused();
    await expect(menu).toContainText('High five!');
    await button(page, 'Pet').click();
    await expect(menu).toContainText('Favourite · Pet');
    await expect(button(page, 'Greet')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Fly').click();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Personality']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Playful')).toHaveAttribute('aria-pressed', 'true');
    await expect(menu).toContainText('Favourite · Pet');
    await expect(menu).toContainText('home');
    await picture(page, 'remember');
});

test('switch personality without changing favourite or movement, with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page);
    const menu = page.getByRole('dialog');
    for (const [name, action] of [['Curious', 'looks around'], ['Brave', 'stands tall'], ['Shy', 'peeks out']]) {
        await button(page, name).click();
        await button(page, 'Greet').click();
        await expect(menu).toContainText('Pebble ' + action);
        await expect(menu).toContainText('Favourite · Greet');
    }
    await button(page, 'Back').click();
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Personality').click();
    await expect(button(page, 'Shy')).toHaveAttribute('aria-pressed', 'true');
});

test('a brave guide remembers its personality and can rest at home during Rescue', async ({ page }) => {
    await meet(page);
    await button(page, 'Brave').click();
    await expect(button(page, 'Greet')).toBeEnabled();
    for (const name of ['Back', 'Close', 'Edit world', 'Worlds', 'Home', 'Choose world', 'Adventures']) {
        await button(page, name).click();
    }
    await page.getByRole('dialog', { name: 'Adventures' }).getByRole('button', { name: 'Rescue', exact: true }).click();
    for (const name of ['Use starter', 'Drive', 'Start adventure', 'My companion', 'Personality']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Brave')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog')).toContainText('Off on an adventure');
    for (const name of ['Back', 'Send home', 'Personality']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('dialog')).toContainText('Back home');
});
