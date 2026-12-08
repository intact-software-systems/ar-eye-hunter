import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    createRallarGroupDirectorAppointment,
    mergeRallarGroupDirectorMetadata,
    readRallarGroupDirectorAppointment
} from '@shared/api/group-director.ts';
import type { GroupRole, GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import {
    resolveRoomDirectorSuccessionCommand,
    type RoomDirectorDeadlineComparison
} from '@shared/api/room-directors/resolve-room-director-succession-command.ts';
import { observeRoomDirectorPresence } from '@shared/api/room-directors/room-director-succession-presence.ts';
import {
    readRoomDirectorSuccession,
    storeRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

import { createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';

interface Seat {
    readonly principalId: string;
    readonly sessionId: string;
    readonly role: GroupRole;
}

const owner: Seat = { principalId: 'owner', sessionId: 'owner', role: 'owner' };
const admin: Seat = { principalId: 'admin', sessionId: 'admin', role: 'admin' };
const guest: Seat = { principalId: 'guest', sessionId: 'guest', role: 'member' };
const watcher: Seat = { principalId: 'watcher', sessionId: 'watcher', role: 'spectator' };
const seats = [owner, admin, guest, watcher];

const openedAtMs = 1_000;
const ownerLeaseEndMs = 15_000;
const policy: RoomDirectorSuccession.Policy = { reconnectWindowMs: 5_000, deputyWindowMs: 2_000, deputyPrincipalId: null };
const deputyPolicy: RoomDirectorSuccession.Policy = { ...policy, deputyPrincipalId: watcher.principalId };
// The owner's lease ends at 15 s; each window then follows the policy above.
const reconnectUntilMs = 20_000;
const deputyUntilMs = 22_000;

function createRoom(): GroupSnapshot {
    const room = createGroupSnapshotFixture({
        applicationId: 'succession',
        workspaceId: 'default',
        groupId: 'room',
        sessionIds: seats.map((seat) => seat.sessionId)
    });
    return {
        ...room,
        members: room.members.map((member) => ({
            ...member,
            role: seats.find((seat) => seat.principalId === member.principalId)?.role ?? member.role
        })),
        activeSessions: room.activeSessions.map((session) =>
            session.sessionId === owner.sessionId ? { ...session, expiresAtEpochMs: ownerLeaseEndMs } : session
        )
    };
}

function compareAt(nowMs: number) {
    return (deadlineEpochMs: number): RoomDirectorDeadlineComparison => nowMs >= deadlineEpochMs ? 'at-or-after' : 'before';
}

function decide(room: GroupSnapshot, seat: Seat, nowMs: number, initialPolicy: RoomDirectorSuccession.Policy | null = policy) {
    return resolveRoomDirectorSuccessionCommand({
        appointment: readRallarGroupDirectorAppointment(room.group.metadata) ?? null,
        succession: readRoomDirectorSuccession(room.group.metadata),
        seat,
        initialPolicy,
        compareDeadline: compareAt(nowMs)
    });
}

function judge(room: GroupSnapshot, seat: Seat, command: RoomDirectorSuccession.Command, nowMs: number) {
    return changeRoomDirectorSuccession({ snapshot: room, actor: seat, command, nowEpochMs: nowMs });
}

function accept(room: GroupSnapshot, seat: Seat, command: RoomDirectorSuccession.Command | undefined, nowMs: number): GroupSnapshot {
    if (command === undefined) {
        throw new Error('Expected a director command.');
    }
    const decision = judge(room, seat, command, nowMs);
    if ('rejectionCode' in decision) {
        throw new Error(decision.message);
    }
    return withMetadata(room, decision.metadata);
}

function withMetadata(room: GroupSnapshot, metadata: ApiJsonObject): GroupSnapshot {
    return { ...room, group: { ...room.group, metadata } };
}

/** The owner opens the room as its own first two decisions say, and the server accepts both. */
function openRoom(initialPolicy: RoomDirectorSuccession.Policy): GroupSnapshot {
    const empty = createRoom();
    const configured = accept(empty, owner, decide(empty, owner, openedAtMs, initialPolicy), openedAtMs);
    return accept(configured, owner, decide(configured, owner, openedAtMs, initialPolicy), openedAtMs);
}

function appointmentOf(room: GroupSnapshot) {
    return readRallarGroupDirectorAppointment(room.group.metadata);
}

describe('the succession command a room seat sends, judged by the server rule', () => {
    it('opens an empty room under an organizer, configuring the app policy first when the app gives one', () => {
        const empty = createRoom();
        const configure = decide(empty, owner, openedAtMs);
        expect(configure).toEqual({
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: 5_000,
            deputyWindowMs: 2_000,
            deputyPrincipalId: null
        });
        const configured = accept(empty, owner, configure, openedAtMs);
        expect(decide(configured, owner, openedAtMs))
            .toEqual({ operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'owner', targetSessionId: 'owner' });
        expect(appointmentOf(openRoom(policy))).toMatchObject({ principalId: 'owner', sessionId: 'owner', epoch: 1 });
        expect(readRoomDirectorSuccession(openRoom(policy).group.metadata)).toMatchObject({
            reconnectWindowMs: 5_000,
            deputyWindowMs: 2_000,
            directorLeaseExpiresAtEpochMs: ownerLeaseEndMs,
            loss: null
        });

        const adminAppoints = decide(empty, admin, openedAtMs, null);
        expect(adminAppoints).toEqual({ operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'admin', targetSessionId: 'admin' });
        expect(appointmentOf(accept(empty, admin, adminAppoints, openedAtMs))).toMatchObject({ principalId: 'admin', epoch: 1 });
    });

    it('leaves an empty room to its organizers', () => {
        const empty = createRoom();
        expect(decide(empty, guest, openedAtMs)).toBeUndefined();
        expect(decide(empty, watcher, openedAtMs, null)).toBeUndefined();
        const guestAppoints = { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'guest', targetSessionId: 'guest' } as const;
        expect(judge(empty, guest, guestAppoints, openedAtMs)).toHaveProperty('rejectionCode', 'group-mutation-rejected');
    });

    it('leaves a director inside its lease, and an appointment without a succession record, in place', () => {
        const room = openRoom(policy);
        for (const seat of seats) {
            expect(decide(room, seat, ownerLeaseEndMs - 1)).toBeUndefined();
        }
        const appointment = createRallarGroupDirectorAppointment({ session: { clientId: 'owner', sessionId: 'owner' }, now: openedAtMs });
        const unrecorded = withMetadata(createRoom(), mergeRallarGroupDirectorMetadata({}, appointment));
        expect(decide(unrecorded, guest, 1_000_000)).toBeUndefined();
        expect(judge(unrecorded, guest, { operation: 'claim-player', expectedDirectorEpoch: 1 }, 1_000_000))
            .toHaveProperty('rejectionCode', 'group-mutation-rejected');
    });

    it('holds a lost seat through the reconnect window, then a player claims it and a spectator cannot', () => {
        const room = openRoom(policy);
        for (const nowMs of [ownerLeaseEndMs, reconnectUntilMs - 1]) {
            expect(decide(room, guest, nowMs)).toBeUndefined();
        }
        const claim = { operation: 'claim-player', expectedDirectorEpoch: 1 } as const;
        expect(judge(room, guest, claim, reconnectUntilMs - 1)).toHaveProperty('rejectionCode', 'group-mutation-rejected');

        expect(decide(room, guest, reconnectUntilMs)).toEqual(claim);
        expect(appointmentOf(accept(room, guest, decide(room, guest, reconnectUntilMs), reconnectUntilMs)))
            .toMatchObject({ principalId: 'guest', epoch: 2 });
        expect(decide(room, watcher, reconnectUntilMs)).toBeUndefined();
        expect(judge(room, watcher, claim, reconnectUntilMs)).toHaveProperty('rejectionCode', 'group-mutation-rejected');
    });

    it('lets a director that returns after its reconnect window with the same session re-claim its seat', () => {
        const returnedAtMs = reconnectUntilMs + 1_000;
        const room = openRoom(policy);
        const renewed = { principalId: owner.principalId, sessionId: owner.sessionId, expiresAtEpochMs: 60_000 };
        const returned: GroupSnapshot = {
            ...withMetadata(room, observeRoomDirectorPresence(room.group.metadata, renewed, returnedAtMs)),
            activeSessions: room.activeSessions.map((session) =>
                session.sessionId === owner.sessionId ? { ...session, expiresAtEpochMs: renewed.expiresAtEpochMs } : session
            )
        };
        expect(readRoomDirectorSuccession(returned.group.metadata)?.loss).toMatchObject({ directorEpoch: 1, reconnectUntilEpochMs: reconnectUntilMs });

        const reclaim = decide(returned, owner, returnedAtMs);
        expect(reclaim).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
        const reclaimed = accept(returned, owner, reclaim, returnedAtMs);
        expect(appointmentOf(reclaimed)).toMatchObject({ principalId: 'owner', sessionId: 'owner', epoch: 2 });
        expect(readRoomDirectorSuccession(reclaimed.group.metadata)?.loss).toBeNull();
    });

    it('counts the reconnect window from the appointment when the lease ended before it', () => {
        // The server sets the lease from a session that outlives the operation, so it never records this shape itself.
        const appointment = createRallarGroupDirectorAppointment({ session: { clientId: 'owner', sessionId: 'owner' }, now: 10_000 });
        const room = withMetadata(
            createRoom(),
            storeRoomDirectorSuccession(mergeRallarGroupDirectorMetadata({}, appointment), {
                ...policy,
                revision: 1,
                spectatorDirectorEpoch: null,
                directorLeaseExpiresAtEpochMs: 8_000,
                loss: null
            })
        );
        const claim = { operation: 'claim-player', expectedDirectorEpoch: 1 } as const;
        expect(decide(room, guest, 14_999)).toBeUndefined();
        expect(judge(room, guest, claim, 14_999)).toHaveProperty('rejectionCode', 'group-mutation-rejected');
        expect(decide(room, guest, 15_000)).toEqual(claim);
        expect(appointmentOf(accept(room, guest, claim, 15_000))).toMatchObject({ principalId: 'guest', epoch: 2 });
    });

    it('reserves a lost seat for the designated deputy, a spectator here, until the deputy window ends or it declines', () => {
        const room = openRoom(deputyPolicy);
        const claimDeputy = { operation: 'claim-deputy', expectedDirectorEpoch: 1 } as const;
        const claimPlayer = { operation: 'claim-player', expectedDirectorEpoch: 1 } as const;
        expect(decide(room, watcher, reconnectUntilMs - 1)).toBeUndefined();
        expect(decide(room, watcher, reconnectUntilMs)).toEqual(claimDeputy);
        expect(appointmentOf(accept(room, watcher, claimDeputy, reconnectUntilMs))).toMatchObject({ principalId: 'watcher', epoch: 2 });
        expect(decide(room, guest, deputyUntilMs - 1)).toBeUndefined();
        expect(judge(room, guest, claimPlayer, deputyUntilMs - 1)).toHaveProperty('rejectionCode', 'group-mutation-rejected');

        expect(decide(room, guest, deputyUntilMs)).toEqual(claimPlayer);
        expect(appointmentOf(accept(room, guest, claimPlayer, deputyUntilMs))).toMatchObject({ principalId: 'guest', epoch: 2 });
        expect(decide(room, watcher, deputyUntilMs)).toBeUndefined();
        expect(judge(room, watcher, claimDeputy, deputyUntilMs)).toHaveProperty('rejectionCode', 'group-mutation-rejected');

        const declined = accept(room, watcher, { operation: 'decline-deputy', expectedDirectorEpoch: 1 }, reconnectUntilMs);
        expect(decide(declined, guest, reconnectUntilMs)).toEqual(claimPlayer);
        expect(decide(declined, watcher, reconnectUntilMs)).toBeUndefined();
        expect(appointmentOf(accept(declined, guest, claimPlayer, reconnectUntilMs))).toMatchObject({ principalId: 'guest', epoch: 2 });
    });

    it('claims nothing while the server-time window cannot place a deadline', () => {
        const room = openRoom(deputyPolicy);
        for (const comparison of ['overlaps', 'unavailable'] as const) {
            for (const seat of seats) {
                expect(resolveRoomDirectorSuccessionCommand({
                    appointment: appointmentOf(room) ?? null,
                    succession: readRoomDirectorSuccession(room.group.metadata),
                    seat,
                    initialPolicy: policy,
                    compareDeadline: () => comparison
                })).toBeUndefined();
            }
        }
    });
});
