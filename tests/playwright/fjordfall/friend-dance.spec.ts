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
    await button(page, 'Dance together').click({ timeout: 2500 });
    await expect(page.getByRole('status').filter({ hasText: 'Our dance' })).toBeVisible();
    await button(page, 'Stop dance').click();
    await button(page, 'My companion').click();
    await button(page, 'My friends').click();
    await button(page, 'Learn a step').click();
    await expect(page.getByText('Learned a step')).toBeVisible();
});
