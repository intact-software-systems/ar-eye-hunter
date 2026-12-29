import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

for (const choice of ['Come with me', 'Stay here']) {
    test(choice + ' remembers one lagoon friend and lets me change my mind offline', async ({ page }) => {
        await page.goto('/');
        for (
            const name of [
                'Start drawing',
                'Ideas',
                'Use starter',
                'More tools',
                'Pose',
                'Keep movement',
                'Bring to life',
                'Step ashore in new Archipelago'
            ]
        ) {
            await button(page, name).click();
        }
        await expect(button(page, 'Edit world')).toBeVisible();
        const friends = button(page, 'Make friends');
        await expect(friends).toBeInViewport({ ratio: 1, timeout: 3000 });
        await friends.click();
        await picture(page, 'first-friend');
        await button(page, 'Back').click();
        await expect(button(page, 'My companion')).toBeHidden();
        await friends.click();
        if (choice === 'Come with me') {
            await page.getByLabel('Friend name').fill('My trout', { timeout: 1500 });
        }
        await button(page, choice).click();
        await expect(friends).toBeHidden();
        await button(page, 'My companion').click();
        const travelling = choice === 'Come with me';
        const change = button(page, travelling ? 'Send home' : 'Come along');
        await expect(change).toBeEnabled();
        await change.click();
        const changed = button(page, travelling ? 'Come along' : 'Send home');
        await expect(changed).toBeEnabled();
        await button(page, 'Close').click();
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        if (choice === 'Come with me') {
            expect(world.objects[0].name).toBe('My trout');
        }
        await button(page, 'Close').click();
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
        });
        await page.context().setOffline(true);
        await page.reload();
        await button(page, 'Enter world').click();
        await button(page, 'My companion').click();
        await expect(changed).toBeEnabled();
        await expect(page.getByRole('dialog', { name: 'My companion' })).toContainText('Archipelago');
    });
}
