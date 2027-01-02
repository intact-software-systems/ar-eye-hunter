// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { readGuestEventAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';

import { forgetRoomVisit, useDatedRoomVisits, type RoomVisit } from '../../src/game-night/game-night-visits.ts';
import { usePrivateTables } from '../../src/kept-table/use-private-tables.ts';
import { scope } from './table-fixture.ts';

vi.mock('../../src/game-night/game-night-visits.ts', () => ({ useDatedRoomVisits: vi.fn(), forgetRoomVisit: vi.fn() }));
vi.mock('@shared-web/browser/rooms/events/guest-event-access.ts', () => ({ readGuestEventAccess: vi.fn() }));

/** What this browser knows of the guest's tables. */
let visits: readonly RoomVisit[];
let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    visits = [{ groupId: 'table', atEpochMs: 1 }];
    vi.mocked(useDatedRoomVisits).mockImplementation(() => visits);
    vi.mocked(forgetRoomVisit).mockImplementation(async (_kind, groupId) => {
        visits = visits.filter((visit) => visit.groupId !== groupId);
    });
    container = document.createElement('div');
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function Library() {
    return usePrivateTables().map(({ visit }) => visit.groupId);
}

/** `readSeat` answers for the seat that the lobby saved for this table. */
async function readLibrary(readSeat: () => Promise<RoomGuestAccess | null>): Promise<string | null> {
    const saved = guestRoomProofKey({ ...scope, groupId: 'table' }, location.origin);
    vi.mocked(readGuestEventAccess).mockImplementation(async (key) => key === saved ? await readSeat() : null);
    await act(async () => root.render(<Library />));
    return container.textContent;
}

const seatUntil = (expiresAtEpochMs: number) => async () => ({ expiresAtEpochMs }) as RoomGuestAccess;

it.each<readonly [string, () => Promise<RoomGuestAccess | null>]>([
    ['the time of its seat runs', seatUntil(Date.now() + 60_000)],
    ['the storage cannot say', async () => {
        throw new Error('storage');
    }]
])('offers a table while %s', async (_reason, readSeat) => {
    expect(await readLibrary(readSeat)).toBe('table');
});

it('hides a table whose time is over by the clock of this device, which can be wrong, and keeps the way back', async () => {
    const seat = seatUntil(Date.now() + 60_000);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    expect(await readLibrary(seat)).toBe('');
    vi.mocked(Date.now).mockRestore();
    await act(async () => root.render(null));
    expect(await readLibrary(seat)).toBe('table');
});
