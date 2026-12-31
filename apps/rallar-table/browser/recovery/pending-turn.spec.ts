import { expect, test } from '@playwright/test';

import { play } from '../players.ts';
import { startParty } from '../start-party.ts';

test('Black Hole waits for the referee before showing the next turn', async ({ browser }) => {
    test.setTimeout(150000);
    const release = Promise.withResolvers<void>();
    let hold = false;
    const [host, guest] = await startParty(browser, /Black Hole/, {
        watch(page, seat) {
            if (seat === 0) {
                void page.routeWebSocket('**/table-play', (socket) => {
                    const referee = socket.connectToServer();
                    referee.onMessage(async (message) => {
                        if (hold) {
                            await release.promise;
                        }
                        socket.send(message);
                    });
                });
            }
        }
    });
    try {
        await expect(host.getByText(/Red to place 1/)).toBeVisible();
        hold = true;
        await play(host, ['A1']);
        await expect(guest.getByText(/Blue to place 1/)).toBeVisible();
        const board = host.getByRole('group', { name: 'Black Hole board' });
        await expect(board.getByRole('button', { disabled: false })).toHaveCount(0);
        await expect.soft(host.getByRole('status')).toContainText(/Sending|Waiting/, { timeout: 2000 });
        await expect(host.getByText(/to place/)).toBeHidden({ timeout: 2000 });

        release.resolve();
        await expect(host.getByRole('status')).toContainText('Friend’s turn');
        await expect(host.getByRole('listitem')).toHaveText(['Red 1 · A1']);
    }
    finally {
        release.resolve();
        await Promise.all([host.close(), guest.close()]);
    }
});
