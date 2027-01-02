import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import { enterTemporaryGame } from '@shared-web/game/temporary-game-seat.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { gameNightNavigation } from '../../src/game-night/game-night-navigation.ts';
import { openPrivateTable } from '../../src/private/open-private-table.ts';
import { rememberApprovedTable } from '../../src/private/remember-approved-table.ts';
import type { TableRoom } from '../../src/table-room.ts';

vi.mock('@shared-web/game/temporary-game-seat.ts', () => ({ enterTemporaryGame: vi.fn() }));
vi.mock('@shared-web/browser/state-read/state-snapshot-http-api.ts', () => ({ findStateGroup: vi.fn() }));
vi.mock('../../src/game-night/table-rollout.ts', () => ({ tableRollout: { nearby: true, parties: true, matchmaking: false } }));
vi.mock('../../src/game-night/game-night-navigation.ts', () => ({ gameNightNavigation: { rememberFriendTable: vi.fn() } }));

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'room' };
let seatFreed: boolean;
let signedIn: boolean;

/** A seat in a room whose host runs another version of the page. */
function roomNamed(displayName: string) {
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host', 'guest'] });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            displayName,
            metadata: { rallarDirectoryListing: 'unlisted' },
            joinMode: 'invite-only' as const,
            temporaryPlayerRoom: true as const,
            maxMembers: 2,
            maxSessionsPerMember: 1
        }
    };
}

beforeEach(() => {
    seatFreed = false;
    signedIn = true;
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'guest' } as ReturnType<typeof rallar.session>);
    vi.spyOn(rallar, 'disconnect').mockImplementation(async () => {
        signedIn = false;
    });
    vi.spyOn(GuestEventTransfer.prototype, 'forget').mockResolvedValue();
    vi.spyOn(GuestEventTransfer.prototype, 'savedAccess').mockResolvedValue({
        clientId: 'guest',
        sessionId: 'session',
        accessToken: 'fixture',
        issuedAtEpochMs: 0,
        expiresAtEpochMs: 60_000
    });
    vi.mocked(enterTemporaryGame).mockResolvedValue({ roomRef, sessionId: 'session', invitationSecret: undefined });
});

afterEach(() => vi.restoreAllMocks());

it('opens an approved table of another rules version as a table and not as a party', async () => {
    const { signal } = new AbortController();
    vi.mocked(findStateGroup).mockResolvedValue(roomNamed('Checkers v99'));
    await expect(rememberApprovedTable(roomRef, signal)).resolves.toBe(true);
    expect(gameNightNavigation.rememberFriendTable).toHaveBeenCalledWith({
        groupId: 'room',
        principalId: 'guest',
        series: '',
        privateSeat: 'waiting'
    });

    vi.mocked(findStateGroup).mockResolvedValue(roomNamed('Blue house'));
    await expect(rememberApprovedTable(roomRef, signal)).resolves.toBe(false);
});

it('tells the player that the versions differ, and frees the seat', async () => {
    const room: Partial<TableRoom['room']> = {
        roomRef,
        snapshot: () => roomNamed('Checkers v99'),
        leave: async () => {
            seatFreed = true;
        }
    };
    vi.spyOn(rallar.rooms, 'session').mockReturnValue(room as TableRoom['room']);
    const opened = await openPrivateTable({ kind: 'return', roomRef }, new AbortController().signal);
    expect(opened.left).toBe('The rules have changed. Update both browsers and create a new table.');
    expect(seatFreed).toBe(true);
    expect(signedIn).toBe(false);
});
