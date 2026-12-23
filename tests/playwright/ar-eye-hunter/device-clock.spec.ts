import { expect } from '@playwright/test';
import { roomBrowserTest, setDeviceClockAhead } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';

// The director's heartbeat lasts 10 s of server time, so a device further ahead than that saw each one as expired.
roomBrowserTest(
    'a director whose device clock is 11 s fast runs the arena for its room',
    async ({ page: host, guest }) => {
        await setDeviceClockAhead(host, 11_000);
        await signInRoomPlayer(host, 'alice', 'arena');
        await signInRoomPlayer(guest, 'bob', 'arena');
        await host.getByRole('button', { name: 'New Arena', exact: true }).click();
        const arena = host.locator('.room-row.active');
        await expect(arena).toHaveAttribute('data-room-id', /.+/);
        const roomId = (await arena.getAttribute('data-room-id'))!;
        await guest.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(guest.locator('.room-row.active')).toHaveAttribute('data-room-id', roomId);

        await appointArenaDirector(host);

        await expect(guest.getByLabel('AR Eye Hunter gameplay canvas', { exact: true }))
            .toHaveAttribute('data-arena-wave-phase', 'active', { timeout: 30_000 });
    }
);
