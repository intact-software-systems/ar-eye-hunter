import { expect, test } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture } from './studio-controls.ts';

test('Play points back to my travelling friend while I edit a machine', async ({ page }) => {
    await meet(page, 'Pebble');
    for (
        const action of [
            'Close',
            'Edit world',
            'Build',
            'Landmarks',
            'Village',
            'Add delivery line',
            'Machines',
            'Delivery line'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const play = button(page, 'Enter world');
    await expect(play).toHaveAccessibleName(/^Play.*friend/i);
    await expect(play).toBeInViewport({ ratio: 1 });
    await expect(play).toHaveText(/Play.*friend/is, { useInnerText: true });
    await picture(page, 'build-companion');
    await play.click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Pebble');
});
