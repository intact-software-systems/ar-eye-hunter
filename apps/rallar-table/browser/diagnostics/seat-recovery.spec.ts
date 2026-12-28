import {
    expect,
    test,
    type WebSocketRoute
} from '@playwright/test';

import {
    admit,
    copyInvitation,
    createGameNight,
    takeSeat
} from '../game-night/guest-lobby.ts';
import { play } from '../players.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(
    process.env.VITE_TABLE_DIAGNOSTICS !== 'true' || process.env.TABLE_GAME_NIGHT_API === 'false',
    'Field build with Game Night only'
);

test('an expired alert and a dropped round have distinct evidence after reconnect', async ({ page, browser }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    await createGameNight(host);
    await admit(page, await copyInvitation(host), 'Hazel');
    const offered = page.waitForResponse(async (response) =>
        response.url().endsWith('/event') && response.ok() && !!(await response.json())?.offer
    );
    await page.getByRole('button', { name: 'Play next' }).click();
    const { lobby, offer } = await (await offered).json();
    await page.getByRole('button', { name: 'Decline' }).click();
    await expect(page.getByRole('button', { name: 'Play next' })).toBeEnabled();

    const tag = crypto.randomUUID().replaceAll('-', '');
    const message = { type: 'rallar-court-ready', lobby, offerRevision: offer.offerRevision, tag };
    const hash = new URLSearchParams({ courtAlert: JSON.stringify(message) });
    await page.goto('/#' + hash);
    await expect(page.getByText(/This table alert has expired/i)).toBeVisible();
    const open = page.getByRole('button', { name: 'Rallar diagnostics' });
    const dialog = page.getByRole('dialog', { name: 'Rallar diagnostics' });
    await open.click();
    await expect(dialog).toContainText(/expired/i);
    await expect(dialog).toContainText(/refresh/i);
    expect((await dialog.innerText()).includes(tag)).toBe(false);
    await page.keyboard.press('Escape');

    const connection = Promise.withResolvers<WebSocketRoute>();
    await page.routeWebSocket('**/table-round', (socket) => {
        socket.connectToServer();
        connection.resolve(socket);
    });
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(page);
    await play(host, ['a3', 'b4']);
    await expect(page.getByText('Your turn')).toBeVisible();
    await (await connection.promise).close({ code: 4000 });
    await expect(page.getByText('Connection lost')).toBeVisible();
    await open.click();
    await expect(dialog).toContainText(/round[^\n]*(offline|disconnected|lost)/i);
    await expect(dialog).toContainText(/expired/i);
    await expect(dialog).toContainText(/claim confirmed|seat taken/i);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
    await open.click();
    await expect(dialog).toContainText(/round reconnected/i);
    await expect(dialog).toContainText(/revision\D*1\b/i);
    await page.keyboard.press('Escape');
    await play(page, ['b6', 'a5']);
    await expect(host.getByText('Your turn')).toBeVisible();
    await host.close();
});
