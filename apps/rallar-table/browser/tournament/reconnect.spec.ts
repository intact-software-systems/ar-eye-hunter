import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a tournament tab clears the reconnect warning as soon as registration recovers', async ({ page }) => {
    await createGameNight(page, 2, 'four-in-a-row');
    let disconnected = true;
    await page.routeWebSocket('**/table-tournament', (socket) => {
        if (disconnected) {
            socket.onMessage(() => socket.send(JSON.stringify({ error: 'Reconnect to Game Night.', view: null })));
        }
        else {
            socket.connectToServer();
        }
    });
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Reconnect to Game Night.' });
    await expect(warning).toBeVisible();
    disconnected = false;
    await expect(page.getByRole('button', { name: 'Open registration' })).toBeVisible();
    await expect(warning).toHaveCount(0, { timeout: 2000 });
});
