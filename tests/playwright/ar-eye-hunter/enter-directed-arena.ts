import { expect, type Page } from '@playwright/test';

import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';

/** Signs both players in, opens an arena on `director`'s page, joins `guest` to it and has `director` direct it. */
export async function enterDirectedArena(director: Page, guest: Page): Promise<void> {
    await Promise.all([signInRoomPlayer(director, 'alice', 'arena'), signInRoomPlayer(guest, 'bob', 'arena')]);
    const directorOperations = director.getByRole('region', { name: 'Arena operations', exact: true });
    const guestOperations = guest.getByRole('region', { name: 'Arena operations', exact: true });
    await directorOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(directorOperations.locator('.room-row.active')).toBeVisible();
    await guestOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
    await expect(guestOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
    await appointArenaDirector(directorOperations);
}
