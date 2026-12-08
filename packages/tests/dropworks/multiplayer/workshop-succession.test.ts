import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    createRallarGroupDirectorAppointment,
    mergeRallarGroupDirectorMetadata,
    readRallarGroupDirectorAppointment
} from '@shared/api/group-director.ts';
import type { GroupRole, GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import { observeRoomDirectorPresence } from '@shared/api/room-directors/room-director-succession-presence.ts';
import {
    decodeRoomDirectorSuccessionCommand,
    readRoomDirectorSuccession,
    storeRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

import { workshopDirectorCommand } from '../../../../apps/dropworks/src/multiplayer/workshop-succession.js';
import { townHostCommand } from '../../../../apps/grumpy-town/src/match/town-host-command.ts';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

interface Seat {
    readonly principalId: string;
    readonly sessionId: string;
    readonly role: GroupRole;
}

const owner: Seat = { principalId: 'owner', sessionId: 'owner', role: 'owner' };
const admin: Seat = { principalId: 'admin', sessionId: 'admin', role: 'admin' };
const guest: Seat = { principalId: 'guest', sessionId: 'guest', role: 'member' };

const appointedAtMs = 1_000;
const ownerLeaseEndMs = 15_000;
// Dropworks configures a 5-second reconnect window before it appoints its owner.
const reconnectUntilMs = ownerLeaseEndMs + 5_000;

function createRoom(): GroupSnapshot {
    const room = createGroupSnapshotFixture({
        applicationId: 'dropworks',
        workspaceId: 'default',
        groupId: 'workshop',
        sessionIds: [owner.sessionId, admin.sessionId, guest.sessionId]
    });
    return {
        ...room,
        members: room.members.map((member) => member.principalId === admin.principalId ? { ...member, role: 'admin' } : member),
        activeSessions: room.activeSessions.map((session) =>
            session.sessionId === owner.sessionId ? { ...session, expiresAtEpochMs: ownerLeaseEndMs } : session
        )
    };
}

function compareAt(nowMs: number) {
    return (deadlineMs: number) => nowMs >= deadlineMs ? 'at-or-after' as const : 'before' as const;
}

/** The view `rooms.readDirector` gives Dropworks for the same room metadata. */
function decideInDropworks(room: GroupSnapshot, seat: Seat, nowMs: number) {
    const metadata = room.group.metadata;
    const view = {
        appointment: readRallarGroupDirectorAppointment(metadata) ?? null,
        succession: readRoomDirectorSuccession(metadata)
    };
    return workshopDirectorCommand(view, seat, room.group.ownerPrincipalId, compareAt(nowMs));
}

function decideInGrumpyTown(room: GroupSnapshot, seat: Seat, nowMs: number) {
    return townHostCommand(room.group.metadata, seat, compareAt(nowMs));
}

function judgeOnServer(room: GroupSnapshot, seat: Seat, command: RoomDirectorSuccession.Command, nowMs: number) {
    return changeRoomDirectorSuccession({ snapshot: room, actor: seat, command, nowEpochMs: nowMs });
}

/** Sends a chosen command as `rooms.changeDirector` does: decoded first, then judged. */
function acceptOnServer(room: GroupSnapshot, seat: Seat, command: unknown, nowMs: number) {
    if (command === undefined) {
        throw new Error('Expected a director command.');
    }
    const decision = judgeOnServer(room, seat, decodeRoomDirectorSuccessionCommand(command), nowMs);
    if ('rejectionCode' in decision) {
        throw new Error(decision.message);
    }
    return withMetadata(room, decision.metadata);
}

function withMetadata(room: GroupSnapshot, metadata: ApiJsonObject): GroupSnapshot {
    return { ...room, group: { ...room.group, metadata } };
}

/** The owner's workshop as Dropworks opens it: its own first two commands, both accepted by the server. */
function createWorkshop(): GroupSnapshot {
    const empty = createRoom();
    const configured = acceptOnServer(empty, owner, decideInDropworks(empty, owner, appointedAtMs), appointedAtMs);
    return acceptOnServer(configured, owner, decideInDropworks(configured, owner, appointedAtMs), appointedAtMs);
}

/** The appointed owner was away past its reconnect window and renews the same session at `nowMs`. */
function createReturnedDirectorWorkshop(nowMs: number): GroupSnapshot {
    const workshop = createWorkshop();
    const renewed = { principalId: owner.principalId, sessionId: owner.sessionId, expiresAtEpochMs: 60_000 };
    return {
        ...withMetadata(workshop, observeRoomDirectorPresence(workshop.group.metadata, renewed, nowMs)),
        activeSessions: workshop.activeSessions.map((session) =>
            session.sessionId === owner.sessionId ? { ...session, expiresAtEpochMs: renewed.expiresAtEpochMs } : session
        )
    };
}

describe('director succession decisions in Dropworks and Grumpy Town, judged by the server rule', () => {
    it('opens an empty room under its owner: Dropworks configures its policy first, Grumpy Town appoints at once', () => {
        const empty = createRoom();
        expect(decideInDropworks(empty, owner, appointedAtMs)).toEqual({
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: 5_000,
            deputyWindowMs: 2_000,
            deputyPrincipalId: null
        });
        const appointOwner = { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'owner', targetSessionId: 'owner' };
        expect(decideInGrumpyTown(empty, owner, appointedAtMs)).toEqual(appointOwner);
        const workshop = createWorkshop();
        expect(readRallarGroupDirectorAppointment(workshop.group.metadata)).toMatchObject({ principalId: 'owner', epoch: 1 });
        expect(readRoomDirectorSuccession(workshop.group.metadata)).toMatchObject({
            reconnectWindowMs: 5_000,
            directorLeaseExpiresAtEpochMs: ownerLeaseEndMs,
            loss: null
        });
    });

    it('leaves an empty room to its organizers, where Dropworks counts only the owner and the server also admits an admin', () => {
        const empty = createRoom();
        expect(decideInDropworks(empty, guest, appointedAtMs)).toBeUndefined();
        expect(decideInGrumpyTown(empty, guest, appointedAtMs)).toBeUndefined();
        const guestAppoints = { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'guest', targetSessionId: 'guest' } as const;
        expect(judgeOnServer(empty, guest, guestAppoints, appointedAtMs)).toHaveProperty('rejectionCode', 'group-mutation-rejected');

        // Dropworks never grants the admin role, so this divergence is unreachable in its rooms.
        expect(decideInDropworks(empty, admin, appointedAtMs)).toBeUndefined();
        const adminAppoints = decideInGrumpyTown(empty, admin, appointedAtMs);
        expect(adminAppoints).toEqual({ operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'admin', targetSessionId: 'admin' });
        const appointed = acceptOnServer(empty, admin, adminAppoints, appointedAtMs);
        expect(readRallarGroupDirectorAppointment(appointed.group.metadata)).toMatchObject({ principalId: 'admin', epoch: 1 });
    });

    it('holds a lost director seat through its reconnect window, then both apps claim it and the server grants the claim', () => {
        const workshop = createWorkshop();
        for (const nowMs of [ownerLeaseEndMs - 1, reconnectUntilMs - 1]) {
            expect(decideInDropworks(workshop, guest, nowMs)).toBeUndefined();
            expect(decideInGrumpyTown(workshop, guest, nowMs)).toBeUndefined();
        }
        const early = { operation: 'claim-player', expectedDirectorEpoch: 1 } as const;
        expect(judgeOnServer(workshop, guest, early, reconnectUntilMs - 1)).toHaveProperty('rejectionCode', 'group-mutation-rejected');

        const claim = { operation: 'claim-player', expectedDirectorEpoch: 1 };
        expect(decideInDropworks(workshop, guest, reconnectUntilMs)).toEqual(claim);
        expect(decideInGrumpyTown(workshop, guest, reconnectUntilMs)).toEqual(claim);
        const claimed = acceptOnServer(workshop, guest, decideInGrumpyTown(workshop, guest, reconnectUntilMs), reconnectUntilMs);
        expect(readRallarGroupDirectorAppointment(claimed.group.metadata)).toMatchObject({ principalId: 'guest', epoch: 2 });
    });

    it('keeps the loss of a director that returns after its reconnect window; Grumpy Town re-claims and the server grants it', () => {
        const returnedAtMs = reconnectUntilMs + 1_000;
        const returned = createReturnedDirectorWorkshop(returnedAtMs);
        expect(readRoomDirectorSuccession(returned.group.metadata)?.loss).toMatchObject({ directorEpoch: 1, reconnectUntilEpochMs: reconnectUntilMs });
        const reclaim = decideInGrumpyTown(returned, owner, returnedAtMs);
        expect(reclaim).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
        const reclaimed = acceptOnServer(returned, owner, reclaim, returnedAtMs);
        expect(readRallarGroupDirectorAppointment(reclaimed.group.metadata)).toMatchObject({ principalId: 'owner', sessionId: 'owner', epoch: 2 });
        expect(readRoomDirectorSuccession(reclaimed.group.metadata)?.loss).toBeNull();
    });

    // B5: Dropworks' director never claims its own seat, so the recorded loss stays until another player claims it.
    it.fails('lets a Dropworks director that returns after its reconnect window re-claim its own seat', () => {
        const returnedAtMs = reconnectUntilMs + 1_000;
        expect(decideInDropworks(createReturnedDirectorWorkshop(returnedAtMs), owner, returnedAtMs))
            .toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
    });

    it('counts a lease that ended before the appointment from the appointment in Grumpy Town and the server, from the lease in Dropworks', () => {
        // The server sets the lease from a session that outlives the operation, so it never records this shape.
        const appointment = createRallarGroupDirectorAppointment({ session: { clientId: 'owner', sessionId: 'owner' }, now: 10_000 });
        const room = withMetadata(
            createRoom(),
            storeRoomDirectorSuccession(mergeRallarGroupDirectorMetadata({}, appointment), {
                revision: 1,
                reconnectWindowMs: 5_000,
                deputyWindowMs: 2_000,
                deputyPrincipalId: null,
                spectatorDirectorEpoch: null,
                directorLeaseExpiresAtEpochMs: 8_000,
                loss: null
            })
        );
        expect(decideInDropworks(room, guest, 13_000)).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
        expect(decideInGrumpyTown(room, guest, 13_000)).toBeUndefined();
        expect(judgeOnServer(room, guest, { operation: 'claim-player', expectedDirectorEpoch: 1 }, 13_000))
            .toHaveProperty('rejectionCode', 'group-mutation-rejected');
        expect(decideInGrumpyTown(room, guest, 15_000)).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
    });
});
