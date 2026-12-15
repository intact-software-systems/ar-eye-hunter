import { expect, test, type Page } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

async function openTricks(page: Page) {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Companion',
            'Fjordfall · 0 objects',
            'Meet companion',
            'My companion',
            'Teach & play'
        ]
    ) {
        await button(page, name).click();
    }
}

test('teach a sequence, recall it after a rest and erase it on this device', async ({ page }) => {
    await openTricks(page);
    await expect(button(page, 'Teach trick')).toBeDisabled();
    await page.getByLabel('Trick name').pressSequentially('Ripple');
    for (const name of ['Hop', 'Spin', 'Undo', 'Wiggle', 'Hop']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Hop · Wiggle · Hop')).toBeVisible();
    await expect(page.getByLabel('Trick stage')).toBeVisible();
    await picture(page, 'teach');
    await button(page, 'Teach trick').click();
    await expect(button(page, 'Show Ripple')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Fly').click();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Teach & play', 'Show Ripple']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('dialog')).toContainText('2/3 · Wiggle');
    await picture(page, 'recall');
    await expect(button(page, 'Forget Ripple')).toBeEnabled();
    await button(page, 'Forget Ripple').click();
    await expect(button(page, 'Show Ripple')).toHaveCount(0);
    await expect(button(page, 'Hop')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Teach & play']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Ripple')).toHaveCount(0);
});
