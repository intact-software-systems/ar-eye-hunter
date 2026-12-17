import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { button, picture } from './studio-controls.ts';

async function meet(page: Page) {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Companion',
            'Fjordfall · 0 objects',
            'Meet companion'
        ]
    ) {
        await button(page, name).click();
    }
    await button(page, 'My companion').click();
    await expect(button(page, 'Forget companion')).toBeEnabled();
}

test('warn before replacing a companion and keep the first one after cancelling', async ({ page }) => {
    await meet(page);
    for (
        const name of [
            'Close',
            'Edit world',
            'Worlds',
            'New world',
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Companion',
            'Fjordfall · 0 objects · 1'
        ]
    ) {
        await button(page, name).click();
    }
    const action = button(page, 'Meet companion');
    const consequence = /replaces your current companion.*personality.*favourites.*tricks.*house/i;
    await expect(action).toHaveAccessibleDescription(consequence);
    for (const [width, height] of [[568, 320], [320, 568], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(action).toBeInViewport({ ratio: 1 });
        await picture(page, 'replacement-' + width);
        await expect(page.getByText(consequence)).toBeInViewport({ ratio: 1 });
    }
    await button(page, 'Cancel').click();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Visiting');
});

test('retry forgetting after device storage fails and keep the choice after reload', async ({ page }) => {
    await meet(page);
    await failDatabaseOpen(page, 'fjordfall-companions', 'once');
    await button(page, 'Forget companion').click();
    const warning = page.getByRole('alert').filter({ hasText: 'Could not forget permanently' });
    await expect(warning).toBeVisible();
    await picture(page, 'forget-failed');
    await page.getByLabel('Play speed').selectOption('0');
    await expect(button(page, 'Resume')).toBeVisible();
    await expect(warning).toBeVisible();
    await button(page, 'Retry').click();
    await expect(warning).toBeHidden();
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'My companion')).toHaveCount(0);
});

test('name a travelling companion and distinguish the local Follow choice', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Launch as…']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Companion')).toContainText('this world only');
    await button(page, 'Back').click();
    await button(page, 'Companion').click();
    await page.getByLabel('Companion name').fill('Pebble');
    await picture(page, 'choose-home');
    await button(page, 'Fjordfall · 0 objects').click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Place in world', exact: true })).toHaveCount(0);
    await button(page, 'Meet companion').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Pebble');
    await picture(page, 'pebble');
});

test('change how an existing companion follows and remember it after a rest', async ({ page }) => {
    await meet(page);
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await button(page, 'Fly').click();
    await expect(menu).toContainText('Flying with you');
    await button(page, 'Send home').click();
    await expect(menu).toContainText('At home');
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Come along').click();
    await expect(menu).toContainText('Flying with you');
    await button(page, 'Ground').click();
    await expect(menu).toContainText('Following you');
});

test('offer a swimming destination when the saved cove has no swimmable water', async ({ page }) => {
    await meet(page);
    await button(page, 'Swim').click();
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu).toContainText('Waiting for water');
    await expect(menu).toContainText('Archipelago');
    await button(page, 'Fly').click();
    await expect(menu).toContainText('Flying with you');
});

test('freeze companion changes until play resumes and can check for water', async ({ page }) => {
    await meet(page);
    await button(page, 'Close').click();
    await page.getByLabel('Play speed').selectOption('0');
    await expect(button(page, 'Resume')).toBeVisible();
    await expect(button(page, 'My companion')).toBeHidden();
    await button(page, 'Resume').click();
    await button(page, 'My companion').click();
    await button(page, 'Swim').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Waiting for water');
});
