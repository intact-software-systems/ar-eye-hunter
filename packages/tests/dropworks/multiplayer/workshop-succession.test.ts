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
    type ResolveRoomDirectorSuccessionCommandInput
} from '@shared/api/room-directors/resolve-room-director-succession-command.ts';
import { observeRoomDirectorPresence } from '@shared/api/room-directors/room-director-succession-presence.ts';
import {
    decodeRoomDirectorSuccessionCommand,
    readRoomDirectorSuccession,
    storeRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

import { workshopDirectorCommand } from '../../../../apps/dropworks/src/multiplayer/workshop-succession.js';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

interface Seat {
    readonly principalId: string;
    readonly sessionId: string;
    readonly role: GroupRole;
}

/** A command as Dropworks' JavaScript returns it, before the server decodes it. */
interface SentCommand {
    readonly seat: Seat;
    readonly command: unknown;
    readonly atMs: number;
}

const owner: Seat = { principalId: 'owner', sessionId: 'owner', role: 'owner' };
const admin: Seat = { principalId: 'admin', sessionId: 'admin', role: 'admin' };
const guest: Seat = { principalId: 'guest', sessionId: 'guest', role: 'member' };

const appointedAtMs = 1_000;
const ownerLeaseEndMs = 15_000;
// Dropworks configures a 5-second reconnect window before it appoints its owner.
const reconnectUntilMs = ownerLeaseEndMs + 5_000;
const workshopPolicy: RoomDirectorSuccession.Policy = { reconnectWindowMs: 5_000, deputyWindowMs: 2_000, deputyPrincipalId: null };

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

function readDirectorView(room: GroupSnapshot): Pick<ResolveRoomDirectorSuccessionCommandInput, 'appointment' | 'succession'> {
    const metadata = room.group.metadata;
    return { appointment: readRallarGroupDirectorAppointment(metadata) ?? null, succession: readRoomDirectorSuccession(metadata) };
}

/** The view `rooms.readDirector` gives Dropworks for the same room metadata. */
function decideInDropworks(room: GroupSnapshot, seat: Seat, nowMs: number) {
    return workshopDirectorCommand(readDirectorView(room), seat, room.group.ownerPrincipalId, compareAt(nowMs));
}

/** The shared decision Grumpy Town sends by, given Dropworks' policy; Dropworks adopts it in Slice 4b. */
function decideInSharedRule(room: GroupSnapshot, seat: Seat, nowMs: number) {
    return resolveRoomDirectorSuccessionCommand({
        ...readDirectorView(room),
        seat,
        initialPolicy: workshopPolicy,
        compareDeadline: compareAt(nowMs)
    });
}

/** Sends a chosen command as `rooms.changeDirector` does: decoded first, then judged. */
function acceptOnServer(room: GroupSnapshot, { seat, command, atMs }: SentCommand): GroupSnapshot {
    if (command === undefined) {
        throw new Error('Expected a director command.');
    }
    const decision = changeRoomDirectorSuccession({
        snapshot: room,
        actor: seat,
        command: decodeRoomDirectorSuccessionCommand(command),
        nowEpochMs: atMs
    });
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
    const configured = acceptOnServer(empty, { seat: owner, command: decideInDropworks(empty, owner, appointedAtMs), atMs: appointedAtMs });
    return acceptOnServer(configured, { seat: owner, command: decideInDropworks(configured, owner, appointedAtMs), atMs: appointedAtMs });
}

describe('director succession decisions in Dropworks against the shared succession decision', () => {
    it('opens an empty room under its owner by configuring its policy first, as the shared decision does', () => {
        const empty = createRoom();
        const configure = {
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: 5_000,
            deputyWindowMs: 2_000,
            deputyPrincipalId: null
        };
        expect(decideInDropworks(empty, owner, appointedAtMs)).toEqual(configure);
        expect(decideInSharedRule(empty, owner, appointedAtMs)).toEqual(configure);
        const workshop = createWorkshop();
        expect(readRallarGroupDirectorAppointment(workshop.group.metadata)).toMatchObject({ principalId: 'owner', epoch: 1 });
        expect(readRoomDirectorSuccession(workshop.group.metadata)).toMatchObject({
            reconnectWindowMs: 5_000,
            directorLeaseExpiresAtEpochMs: ownerLeaseEndMs,
            loss: null
        });
    });

    it('leaves an empty room to its owner, where the shared decision also admits an admin', () => {
        const empty = createRoom();
        expect(decideInDropworks(empty, guest, appointedAtMs)).toBeUndefined();
        // Dropworks never grants the admin role, so this divergence is unreachable in its rooms.
        expect(decideInDropworks(empty, admin, appointedAtMs)).toBeUndefined();
        expect(decideInSharedRule(empty, admin, appointedAtMs)).toMatchObject({ operation: 'configure', expectedDirectorEpoch: 0 });
    });

    it('holds a lost director seat through its reconnect window, then claims it as the shared decision does', () => {
        const workshop = createWorkshop();
        for (const nowMs of [ownerLeaseEndMs - 1, reconnectUntilMs - 1]) {
            expect(decideInDropworks(workshop, guest, nowMs)).toBeUndefined();
        }
        expect(decideInDropworks(workshop, guest, reconnectUntilMs)).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
    });

    // B5: Dropworks' director never claims its own seat, so the recorded loss stays until another player claims it.
    it.fails('lets a Dropworks director that returns after its reconnect window re-claim its own seat', () => {
        const returnedAtMs = reconnectUntilMs + 1_000;
        const workshop = createWorkshop();
        const renewed = { principalId: owner.principalId, sessionId: owner.sessionId, expiresAtEpochMs: 60_000 };
        const returned = withMetadata(workshop, observeRoomDirectorPresence(workshop.group.metadata, renewed, returnedAtMs));
        expect(readRoomDirectorSuccession(returned.group.metadata)?.loss).toMatchObject({ directorEpoch: 1, reconnectUntilEpochMs: reconnectUntilMs });
        expect(decideInDropworks(returned, owner, returnedAtMs)).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
    });

    it('counts a lease that ended before the appointment from the lease, where the shared decision counts from the appointment', () => {
        // The server sets the lease from a session that outlives the operation, so it never records this shape.
        const appointment = createRallarGroupDirectorAppointment({ session: { clientId: 'owner', sessionId: 'owner' }, now: 10_000 });
        const room = withMetadata(
            createRoom(),
            storeRoomDirectorSuccession(mergeRallarGroupDirectorMetadata({}, appointment), {
                ...workshopPolicy,
                revision: 1,
                spectatorDirectorEpoch: null,
                directorLeaseExpiresAtEpochMs: 8_000,
                loss: null
            })
        );
        expect(decideInDropworks(room, guest, 13_000)).toEqual({ operation: 'claim-player', expectedDirectorEpoch: 1 });
        expect(decideInSharedRule(room, guest, 13_000)).toBeUndefined();
    });
});
