// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { clearSession, writeSession } from '@shared/api/auth.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';

import { readGuestSeat } from '../../../src/kept-table/read-guest-seat.ts';
import { readTurnAlertVisit } from '../../../src/kept-table/turn-alerts/turn-alert-rooms.ts';
import { tableData } from '../../../src/library/table-data.ts';

vi.mock('../../../src/kept-table/read-guest-seat.ts', () => ({ readGuestSeat: vi.fn() }));

/** The tables whose player turned the notifications on, as this browser stored them. */
let remembered: Record<string, string>;

beforeEach(() => {
    clearSession();
    remembered = {};
    vi.mocked(readGuestSeat).mockResolvedValue(null);
    vi.spyOn(tableData, 'open').mockResolvedValue(
        { get: async (groupId) => remembered[groupId] } as Partial<RallarDataStore<string>> as never
    );
});

function signIn(clientId: string) {
    writeSession({ clientId, accessToken: 'token', username: clientId, sessionId: 'session', expiresAtEpochMs: 1 });
}

it('leads a guest to the seat of this browser, whoever is signed in', async () => {
    signIn('ben');
    vi.mocked(readGuestSeat).mockResolvedValue({} as RoomGuestAccess);
    expect(await readTurnAlertVisit('table')).toEqual({ groupId: 'table', series: '', privateSeat: 'playing' });
});

it('leads to the account that turned the notifications on, also after its sign-in ended', async () => {
    remembered = { table: 'ada' };
    expect(await readTurnAlertVisit('table')).toEqual({ groupId: 'table', series: '', principalId: 'ada' });
    signIn('ben');
    expect(await readTurnAlertVisit('table')).toEqual({ groupId: 'table', series: '', principalId: 'ada' });
});

it('leads to the signed-in account when this browser remembers nothing', async () => {
    signIn('ada');
    expect(await readTurnAlertVisit('table')).toEqual({ groupId: 'table', series: '', principalId: 'ada' });
});
