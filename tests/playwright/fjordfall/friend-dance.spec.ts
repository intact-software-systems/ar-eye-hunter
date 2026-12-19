import { expect, test } from '@playwright/test';

import { meet, prepareSecondFriend } from './meet-friends.ts';
import { button } from './studio-controls.ts';

test('two friends dance, then the visitor chooses to learn one step', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await meet(page, 'Mouse');
    await prepareSecondFriend(page);
    for (
        const label of [
            'Meet companion',
            'My companion',
            'My friends',
            'Come along',
            'My friends',
            'Introduce',
            'My companion',
            'My friends'
        ]
    ) {
        await button(page, label).click();
    }
    await button(page, 'Copy my steps').click({ timeout: 2200 });
    await expect(page.getByText('Follow the leader')).toBeVisible();
    await button(page, 'Stop copying').click();
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await button(page, 'Dance together').click({ timeout: 2500 });
    await expect(page.getByRole('status').filter({ hasText: 'Our dance' })).toBeVisible();
    await button(page, 'Stop dance').click();
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await button(page, 'Learn a step').click();
    await expect(page.getByText('Learned a step')).toBeVisible();
});

test('a visitor borrows wings for a short ride at the decorated house', async ({ page }) => {
    await meet(page, 'Swift');
    await prepareSecondFriend(page);
    for (
        const label of [
            'Meet companion',
            'My companion',
            'Decorate house',
            'Round',
            'Save home',
            'My friends',
            'Come along',
            'My friends',
            'Introduce',
            'My companion',
            'My friends'
        ]
    ) {
        await button(page, label).click({ timeout: 5500 });
    }
    await button(page, 'Borrow wings for a ride').click({ timeout: 2000 });
    await button(page, 'No thanks').click({ timeout: 2000 });
    await button(page, 'Borrow wings for a ride').click();
    await button(page, 'Fly together').click();
    await button(page, 'Land now').click();
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await button(page, 'Porch party').click();
    await expect(page.getByText('Welcome · Round')).toBeVisible();
    await button(page, 'End party').click();
});
