import { expect, test, type Page } from '@playwright/test';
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
    await expect(button(page, 'Meet companion')).toHaveAccessibleDescription(/replaces your current companion/i);
    await picture(page, 'replacement');
    await button(page, 'Cancel').click();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Visiting');
});

test('retry forgetting after device storage fails and keep the choice after reload', async ({ page }) => {
    await meet(page);
    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall-companions') {
                indexedDB.open = open;
                throw new Error('Storage unavailable');
            }
            return open(name, version);
        };
    });
    await button(page, 'Forget companion').click();
    const warning = page.getByRole('alert').filter({ hasText: 'Could not forget permanently' });
    await expect(warning).toBeVisible();
    await picture(page, 'forget-failed');
    await button(page, 'Retry').click();
    await expect(warning).toBeHidden();
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'My companion')).toHaveCount(0);
});
