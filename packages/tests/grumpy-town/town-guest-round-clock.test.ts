import { computeGroupClockUpdate } from '@shared-server/rallar-system/group-state/mutation/aggregate/compute-group-clock-update.ts';
import type { RoomClockMutation } from '@shared/api/group-deadlines/room-clock.ts';
import { readRoomTimeline } from '@shared/api/group-deadlines/room-timeline.ts';
import type { RoomTimelineAdvance, RoomTimelineExtension } from '@shared/api/group-deadlines/room-timeline.ts';
import type { Group, GroupMember, GroupRef } from '@shared/api/group-types.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { expect, it } from 'vitest';
import { permitsFinishingGuestAction, writeGuestRoundClock } from '../../../apps/grumpy-town/src/match/guest-round-clock.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

it('binds only the starting players and includes the countdown in the server deadline', async () => {
    const writes: RoomTimelineAdvance[] = [];
    const room = { applicationId: 'game', workspaceId: 'friends', groupId: 'square' };
    await writeGuestRoundClock({
        advanceTimeline: async (_room, change) => {
            writes.push(change);
        },
        extendTimeline: async () => {
            throw new Error('unexpected extension');
        }
    }, {
        room,
        matchId: 'round-a',
        directorEpoch: 2,
        timeline: null,
        action: { kind: 'start', durationMs: 183000, players: ['owner', 'guest'] }
    });
    expect(writes).toEqual([{
        name: 'guest-play',
        phase: 'round-a',
        expectedRevision: 0,
        expectedDirectorEpoch: 2,
        durationMs: 183000,
        participantPrincipalIds: ['owner', 'guest']
    }]);
});

it('starts the clock again when the round starts again after a lost start, and repeats an unanswered start as the same request', async () => {
    const room = { applicationId: 'game', workspaceId: 'friends', groupId: 'square' };
    const writes: { readonly expectedRevision: number; readonly requestId: string; }[] = [];
    const port = {
        advanceTimeline: async (_room: GroupRef, change: RoomTimelineAdvance, requestId: string) => {
            writes.push({ expectedRevision: change.expectedRevision, requestId });
        },
        extendTimeline: async () => {
            throw new Error('unexpected extension');
        }
    };
    const start = {
        room,
        matchId: 'round-a',
        directorEpoch: 1,
        timeline: null,
        action: { kind: 'start', durationMs: 183000, players: ['owner', 'guest'] }
    } as const;
    await writeGuestRoundClock(port, start);
    await writeGuestRoundClock(port, start);
    await writeGuestRoundClock(port, {
        ...start,
        directorEpoch: 2,
        timeline: {
            name: 'guest-play',
            revision: 1,
            phase: 'round-a',
            startedAtRevision: 1,
            startedAtEpochMs: 1000,
            startedBy: 'director',
            status: 'running',
            endsAtEpochMs: 184000
        }
    });
    expect(writes.map((write) => write.expectedRevision)).toEqual([0, 0, 1]);
    expect(writes[1].requestId).toBe(writes[0].requestId);
    expect(writes[2].requestId).not.toBe(writes[0].requestId);
});

it('retries a round extension using the same request identity and stops once the room reflects it', async () => {
    const requests: string[] = [];
    const port = {
        advanceTimeline: async () => {
            throw new Error('unexpected advance');
        },
        extendTimeline: async (_room: GroupRef, _change: RoomTimelineExtension, requestId: string) => {
            requests.push(requestId);
            if (requests.length === 1) {
                throw new Error('lost acknowledgement');
            }
        }
    };
    const change = {
        room: { applicationId: 'game', workspaceId: 'friends', groupId: 'square' },
        matchId: 'round-a',
        directorEpoch: 2,
        timeline: {
            name: 'guest-play',
            revision: 4,
            phase: 'round-a',
            startedAtRevision: 3,
            startedAtEpochMs: 1000,
            startedBy: 'director',
            status: 'running',
            endsAtEpochMs: 184000
        },
        action: { kind: 'extend', durationMs: 60000, totalDurationMs: 243000 }
    } as const;
    await expect(writeGuestRoundClock(port, change)).rejects.toThrow('lost acknowledgement');
    await writeGuestRoundClock(port, change);
    await writeGuestRoundClock(port, { ...change, timeline: { ...change.timeline, revision: 5, endsAtEpochMs: 244000 } });
    expect(requests).toEqual(['grumpy-town-guest-round-extend-round-a-243000', 'grumpy-town-guest-round-extend-round-a-243000']);
});

it('allows a finishing guest to exchange controls and checkpoints only in the admitted round', () => {
    for (const kind of ['controls', 'proposal', 'ack', 'commit']) {
        expect(permitsFinishingGuestAction('round-a', { matchId: 'round-a', action: { kind } })).toBe(true);
        expect(permitsFinishingGuestAction('round-a', { matchId: 'round-b', action: { kind } })).toBe(false);
    }
    for (const kind of ['ready', 'extend', 'start', 'rematch']) {
        expect(permitsFinishingGuestAction('round-a', { matchId: 'round-a', action: { kind } })).toBe(false);
    }
});

it('gives a round started again its own end for extensions, for a guest whose time runs out and for one who joined since', async () => {
    const HOUR_MS = 3_600_000;
    const snapshot = createGroupSnapshotFixture({ applicationId: 'game', workspaceId: 'friends', groupId: 'square', sessionIds: ['owner', 'guest', 'late'] });
    const [owner, first, second] = snapshot.members;
    const guest: GroupMember = { ...first, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 4 * HOUR_MS } };
    const late: GroupMember = { ...second, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 4 * HOUR_MS } };
    const firstStart = 4 * HOUR_MS - 60_000;
    const secondStart = firstStart + 14_000;
    let group: Group = snapshot.group;
    const startAt = async (now: number, members: readonly GroupMember[]) =>
        await writeGuestRoundClock(
            createServerClock(() => group, (next) => {
                group = next;
            }, { now, members }),
            {
                room: snapshot.group,
                matchId: 'round-a',
                directorEpoch: 1,
                timeline: readRoomTimeline(group.metadata, 'guest-play'),
                action: {
                    kind: 'start',
                    durationMs: 183_000,
                    players: members.map((member) => member.principalId)
                }
            }
        );

    await startAt(firstStart, [owner, guest]);
    await startAt(secondStart, [owner, guest, late]);

    const lastMoment = secondStart + 182_000;
    expect(roomGuestAccessMode(group, guest, lastMoment)).toBe('finish-round');
    expect(roomGuestAccessMode(group, late, lastMoment)).toBe('finish-round');
    await writeGuestRoundClock(
        createServerClock(() => group, (next) => {
            group = next;
        }, { now: lastMoment, members: [owner, guest, late] }),
        {
            room: snapshot.group,
            matchId: 'round-a',
            directorEpoch: 1,
            timeline: readRoomTimeline(group.metadata, 'guest-play'),
            action: { kind: 'extend', durationMs: 60_000, totalDurationMs: 243_000 }
        }
    );
    expect(readRoomTimeline(group.metadata, 'guest-play')).toMatchObject({ status: 'running', endsAtEpochMs: secondStart + 243_000 });
});

/** The room's own clock rules behind the page's writes, at one server time. */
function createServerClock(
    read: () => Group,
    write: (group: Group) => void,
    { now, members }: { readonly now: number; readonly members: readonly GroupMember[]; }
) {
    const apply = (command: RoomClockMutation): void => {
        const next = computeGroupClockUpdate({ group: read(), command, now, members });
        if ('rejectionCode' in next) {
            throw new Error(next.message);
        }
        write(next);
    };
    return {
        advanceTimeline: async (_room: GroupRef, change: RoomTimelineAdvance) => apply({ ...change, operation: 'advance-phase' }),
        extendTimeline: async (_room: GroupRef, change: RoomTimelineExtension) => apply({ ...change, operation: 'extend-phase' })
    };
}
