import { expect, test } from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });

test('Mist Patrol supports private keyboard setup and offline Expert play at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Mist Patrol' }).tap();
    await page.getByText('How to play').click();
    await expect(page.getByText(/Lark beats Reed/)).toBeVisible();
    await page.getByRole('button', { name: 'Expert' }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    const board = page.getByRole('group', { name: 'Mist Patrol board' });
    await board.getByRole('button', { name: 'Zoom in' }).tap();
    await board.getByRole('button', { name: 'Fit board' }).tap();
    await board.getByRole('button', { name: 'Change formation' }).press('Space');
    await expect(board.getByRole('button', { name: /B1.*Tide/ })).toBeVisible();
    await page.context().setOffline(true);
    await board.getByRole('button', { name: 'Deploy patrol' }).press('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(board.getByRole('button', { name: /Blue.*hidden/ })).toHaveCount(3);
    await board.getByRole('button', { name: /A1.*Lark/ }).tap();
    await board.getByRole('button', { name: /A2.*Step/ }).tap();
    await expect(page.getByRole('listitem')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.context().setOffline(false);
    await page.reload();
    await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name: 'Mist Patrol' }).click();
    await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
});

test('Mist Patrol covers every local handover and rotates named players', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Mist Patrol' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bo');
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Mist Patrol board' });
    await expect(board).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Ada' }).click();
    await expect(board).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(board).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Ada' }).click();
    await page.getByRole('button', { name: 'Deploy patrol' }).click();
    await expect(board).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Bo' }).click();
    await expect(board.getByRole('button', { name: /Red.*hidden/ })).toHaveCount(3);
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('button', { name: 'Ready · Bo' })).toBeVisible();
    await expect(board).toHaveCount(0);
});

test('Mist Patrol restores private Friend deployment and supports a unanimous switch', async ({ browser }) => {
    test.setTimeout(180000);
    const seen = new Set<number>();
    let disclosed = false;
    const pages = await startParty(browser, /Mist Patrol/, {
        watch(page, seat) {
            page.on('websocket', (socket) => {
                if (!socket.url().endsWith('/table-play')) {
                    return;
                }
                socket.on('framereceived', ({ payload }) => {
                    const frame = String(payload);
                    const position = JSON.parse(frame)?.match?.position;
                    if (position?.turn === 2) {
                        seen.add(seat);
                        disclosed ||= /orders|deploy LRT|deploy LTR/.test(frame) ||
                            position.board.some((marker: { seat: number; role: string | null; } | null) =>
                                marker && marker.seat !== seat && marker.role !== null
                            );
                    }
                });
            });
        }
    });
    const [host, guest] = pages;
    try {
        await host.getByRole('button', { name: 'Deploy patrol' }).click();
        await guest.getByRole('button', { name: 'Change formation' }).click();
        await guest.getByRole('button', { name: 'Deploy patrol' }).click();
        await expect(host.getByRole('listitem')).toHaveText(['Red deployed', 'Blue deployed']);
        await reconnect(guest);
        expect(seen).toEqual(new Set([0, 1]));
        expect(disclosed).toBe(false);
        await expect(guest.getByRole('button', { name: /B5.*Tide/ })).toBeVisible();
        await expect(guest.getByRole('button', { name: /Red.*hidden/ })).toHaveCount(3);
        await guest.getByRole('button', { name: 'Resign' }).click();
        await guest.getByRole('button', { name: 'Confirm resignation' }).click();
        await host.getByRole('button', { name: 'Choose another game' }).click();
        await host.getByRole('button', { name: 'Suggest Sugoroku' }).click();
        await guest.getByRole('button', { name: 'Play Sugoroku' }).click();
        for (const page of pages) {
            await expect(page.getByRole('heading', { name: 'Sugoroku' })).toBeVisible();
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});
