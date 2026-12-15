import { expect, test, type Page } from '@playwright/test';
import { button, drawBoot, picture } from './studio-controls.ts';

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

test('copy my own boot with reduced motion, replay a missed turn and celebrate together', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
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
            'Teach & play'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Trick name').pressSequentially('Twist');
    await button(page, 'Spin').click();
    await button(page, 'Hop').click();
    await button(page, 'Teach trick').click();
    await button(page, 'Copy Twist').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('status')).toHaveText('Watch me · 1/2 · Spin');
    await expect(button(page, 'Spin')).toBeDisabled();
    await expect(dialog).toContainText('Your turn');
    await button(page, 'Hop').click();
    await expect(dialog).toContainText('Try that move again');
    await button(page, 'Watch again').click();
    await expect(dialog).toContainText('Your turn');
    await button(page, 'Spin').click();
    await picture(page, 'copy');
    await button(page, 'Hop').click();
    await expect(dialog).toContainText('Perfect match');
    await picture(page, 'match');
    await button(page, 'Play again').click();
    await button(page, 'Back').click();
    await expect(button(page, 'Show Twist')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Close').click();
    await expect(button(page, 'Edit world')).toBeVisible();
});

test('retry a temporary lesson and keep repeated moves without overwriting a name', async ({ page }) => {
    await openTricks(page);
    await expect(button(page, 'Hop')).toBeEnabled();
    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        window.addEventListener('restore-companion-storage', () => {
            indexedDB.open = open;
        }, { once: true });
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall-companions') {
                throw new Error('No lesson storage');
            }
            return open(name, version);
        };
    });
    const title = page.getByLabel('Trick name');
    await title.fill('Bounce');
    for (let i = 0; i < 5; i++) {
        await button(page, 'Hop').click();
    }
    await expect(button(page, 'Spin')).toBeDisabled();
    await button(page, 'Teach trick').click();
    await expect(page.getByRole('alert').filter({ hasText: 'session only' })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('restore-companion-storage')));
    await button(page, 'Retry saving').click();
    await expect(button(page, 'Retry saving')).toBeHidden();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Teach & play']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Bounce')).toBeEnabled();
    await title.fill(' bounce ');
    await button(page, 'Spin').click();
    await expect(page.getByText('Choose a different name.')).toBeVisible();
    await expect(button(page, 'Teach trick')).toBeDisabled();
});
