import { expect, test, type Page } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

async function reopenFriends(page: Page) {
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
}

test('remember a walking place offline until the player forgets it', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await meet(page, 'Pebble');
    await button(page, 'My friends').click();
    await picture(page, 'before-walks');
    await expect(button(page, 'Play here')).toBeInViewport({ ratio: 1 });
    await button(page, 'Play here').click();
    await expect(button(page, 'Pause walks')).toBeEnabled();
    await picture(page, 'walks');
    await button(page, 'Pause walks').click();
    await expect(button(page, 'Resume walks')).toBeEnabled();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await reopenFriends(page);
    for (const name of ['Back', 'Come along', 'My friends']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Walks are paused.')).toBeVisible({ timeout: 2000 });
    await button(page, 'Resume walks').click();
    await expect(button(page, 'Pause walks')).toBeEnabled();
    await expect(page.getByText('Walks start when you send this friend home.')).toBeVisible();
    for (const name of ['Back', 'Send home', 'My friends']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Pause walks')).toBeEnabled();
    await reopenFriends(page);
    await button(page, 'Forget place').click();
    await expect(button(page, 'Play here')).toBeEnabled();
    await reopenFriends(page);
    await expect(button(page, 'Play here')).toBeEnabled();
    await expect(button(page, 'Forget place')).toHaveCount(0);
});

test('return to the explorer before marking a walking place in free flight', async ({ page }) => {
    await meet(page, 'Pebble');
    for (const name of ['Close', 'Free flight', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Play here')).toBeDisabled({ timeout: 2000 });
    await expect(page.getByText('Stand on the ground where you want to play.')).toBeVisible();
    for (const name of ['Back', 'Close', 'Return to avatar', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Play here')).toBeEnabled();
});

test('suggest a nearby resting spot then move the meeting place', async ({ page }) => {
    await meet(page, 'Pebble');
    await button(page, 'My friends').click();
    await button(page, 'Rest nearby').click({ timeout: 2500 });
    await expect(button(page, 'Pause walks')).toBeEnabled();
    await button(page, 'Move here').click();
    await expect(button(page, 'Forget place')).toBeEnabled();
    await button(page, 'Forget place').click();
    await expect(button(page, 'Rest nearby')).toBeEnabled();
});
