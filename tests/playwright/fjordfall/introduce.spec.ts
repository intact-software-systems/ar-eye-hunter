import { expect, test } from '@playwright/test';

import {
    meet,
    meetFromDrawing,
    prepareSecondFriend
} from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';
import { visibleTrout } from './visible-trout.ts';

test('introduce two Pebbles and recognise their greeting offline', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page, 'Pebble');
    await prepareSecondFriend(page);
    for (const name of ['Meet companion', 'My companion', 'My friends', 'Come along', 'My friends']) {
        await button(page, name).click();
    }
    const menu = page.getByRole('dialog', { name: 'My companion' });
    await expect(menu.getByText('Pebble', { exact: true })).toHaveCount(2);
    await expect(menu.getByText('Lives here')).toBeVisible();
    await expect(menu.getByText('Visiting')).toBeVisible();
    await picture(page, 'before-introduction');
    await expect(button(page, 'Introduce')).toBeEnabled();
    await button(page, 'Introduce').click();
    await expect(menu).toBeHidden();
    const greeting = page.getByRole('status').filter({ hasText: 'First meeting' });
    const markedGreeting = /[★◆♥✿] \w+ \w+/u;
    await expect(greeting).toHaveText(markedGreeting);
    const label = (await greeting.innerText()).match(markedGreeting)![0];
    await picture(page, 'first-meeting');
    await expect.poll(() => visibleTrout(page), { timeout: 2500 }).toBe(2);
    const portraits = greeting.locator('svg');
    await expect(portraits).toHaveCount(2, { timeout: 1000 });
    for (const portrait of await portraits.all()) {
        await expect(portrait).toBeInViewport({ ratio: 1 });
    }
    for (const name of ['My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(menu).toContainText(label);
    await button(page, 'Greet again').click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'Friends again' })).toContainText(label);
    await picture(page, 'reunion');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'My friends']) {
        await button(page, name).click();
    }
    await picture(page, 'offline-greeting');
    await expect(menu).toContainText(label);
    await expect(button(page, 'Greet again')).toBeEnabled();
    await button(page, 'Come along').click();
    await button(page, 'My friends').click();
    await expect(menu).toContainText(label);
});

test('two friends offer a quiet game after their greeting', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page, 'Pipkin');
    await prepareSecondFriend(page);
    for (const name of ['Meet companion', 'My companion', 'My friends', 'Come along', 'My friends', 'Introduce']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('status').filter({ hasText: 'First meeting' })).toBeVisible();
    const invitation = page.getByRole('status').filter({ hasText: 'Pass the star?' });
    await expect(invitation).toBeInViewport({ ratio: .99, timeout: 25000 });
    await expect(invitation.getByLabel('Visitor has the toy')).toBeVisible();
    await expect(invitation.getByLabel('Resident has the toy')).toBeVisible();
    await picture(page, 'star');
    await button(page, 'Join in').click();
    const game = page.getByRole('group', { name: 'Play together' });
    await expect(game).toBeInViewport({ ratio: .99 });
    await picture(page, 'playing');
    await button(page, 'Pass to visitor').click();
    await expect(game).toContainText('passes back');
    await expect(game).toContainText('Your turn');
    await page.setViewportSize({ width: 568, height: 320 });
    await button(page, 'Pass to visitor').click({ trial: true, position: { x: 10, y: 16 }, timeout: 3000 });
    await expect(game).toBeInViewport({ ratio: .99 });
    await button(page, 'Pass to resident').click();
    await picture(page, 'returning');
    await button(page, 'Stop').click();
    await expect(game).toBeHidden();
    await button(page, 'My companion').click();
    await expect(button(page, 'Send home')).toBeEnabled();
    await button(page, 'My friends').click();
    await expect(page.getByText('Favourite game · Pass the star')).toBeVisible();
    await expect(button(page, 'Move meeting')).toBeEnabled({ timeout: 2000 });
    await button(page, 'Maybe later').click();
    await expect(button(page, 'Hang portrait')).toHaveCount(0);
    await button(page, 'Back').click();
    await button(page, 'My friends').click();
    await button(page, 'Hang portrait').click({ timeout: 3000 });
    await expect(button(page, 'Hang portrait')).toHaveCount(0);
    await button(page, 'Move meeting').click();
    await expect(button(page, 'Move meeting')).toBeEnabled();
    for (const action of ['Back', 'Close', 'Quick build', 'Draw a creation', 'Explore world']) {
        await button(page, action).click();
    }
    await expect(page.getByText(/Our dance ·/)).toBeVisible({ timeout: 15000 });
    await button(page, 'Stop dance').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await expect(button(page, 'Hang portrait')).toHaveCount(0);
    await button(page, 'Forget meeting').click();
    await expect(button(page, 'Meet here')).toBeEnabled();
    await button(page, 'Forget game').click();
    await expect(button(page, 'Forget game')).toHaveCount(0);
});

test('quiet keeps a manual greeting and the companion controls available', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const wildlife = page.getByRole('combobox', { name: 'Ambient wildlife' });
    await wildlife.selectOption('Off');
    await expect(wildlife).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await meetFromDrawing(page, 'Pebble');
    await prepareSecondFriend(page);
    for (const name of ['Meet companion', 'My companion', 'My friends', 'Come along', 'My friends', 'Introduce']) {
        await button(page, name).click();
    }
    const greeting = page.getByRole('status').filter({ hasText: 'First meeting' });
    await expect(greeting).toBeVisible();
    await expect(greeting).toBeHidden({ timeout: 17000 });
    await expect(button(page, 'Join in')).toHaveCount(0);
    await button(page, 'My companion').click();
    await expect(button(page, 'Send home')).toBeEnabled();
    await button(page, 'My friends').click();
    await button(page, 'Greet again').click();
    await expect(page.getByRole('status').filter({ hasText: 'Friends again' })).toBeVisible();
});

test('two Pebbles hide a toy, then recognise their favourite game', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page, 'Pebble');
    await prepareSecondFriend(page);
    for (
        const name of [
            'Meet companion',
            'My companion',
            'My friends',
            'Come along',
            'My friends',
            'Introduce',
            'Join in'
        ]
    ) {
        await button(page, name).click({ timeout: 22000 });
    }
    await button(page, 'Hide the toy').click({ timeout: 3200 });
    await expect(page.getByText('Who has it?')).toBeVisible();
    for (const side of ['visitor', 'resident']) {
        await button(page, 'Look by ' + side).click();
        await expect(page.getByText('Who has it?')).toBeVisible();
    }
    await button(page, 'Stop').click();
    for (const name of ['My companion', 'My friends']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Favourite game · Hide the star')).toBeVisible();
    await button(page, 'Greet again').click();
    await expect(page.getByText('Hide the star?')).toBeVisible({ timeout: 15000 });
    await button(page, 'Join in').click();
    await expect(page.getByText('Who has it?')).toBeVisible();
    await button(page, 'Stop').click();
});
