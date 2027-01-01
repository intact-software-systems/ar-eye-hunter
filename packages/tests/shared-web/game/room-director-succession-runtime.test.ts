import { describe, expect, it } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    readRallarGroupDirectorAppointment,
    type RallarGroupDirectorAppointment
} from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import { observeRoomDirectorPresence } from '@shared/api/room-directors/room-director-succession-presence.ts';
import {
    decodeRoomDirectorSuccessionCommand,
    readRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { toDirectorAppointment } from '../director-group-snapshot-fixture.ts';

const owner: RoomDirectorSuccessionRuntime.Seat = { principalId: 'owner', sessionId: 'owner' };
const guest: RoomDirectorSuccessionRuntime.Seat = { principalId: 'guest', sessionId: 'guest' };

/** A lost director's seat waits five seconds for it to reconnect; the room names no deputy. */
const policy: RoomDirectorSuccession.Policy = { reconnectWindowMs: 5_000, deputyWindowMs: 2_000, deputyPrincipalId: null };

const openedAtMs = 1_000;
const ownerLeaseEndMs = 15_000;
const reconnectUntilMs = ownerLeaseEndMs + policy.reconnectWindowMs;

/**
 * One room whose director metadata the server rule changes: `changeDirector` decodes and judges a command as the room
 * service does, at the room's current time.
 */
class FakeRoom implements RoomDirectorSuccessionRuntime.Session {
    readonly roomRef = { applicationId: 'game', workspaceId: 'default', groupId: 'room' };
    readonly sent: RoomDirectorSuccession.Command[] = [];
    room: GroupSnapshot;
    nowMs = openedAtMs;

    constructor() {
        const room = createGroupSnapshotFixture({ ...this.roomRef, sessionIds: [owner.sessionId, guest.sessionId] });
        this.room = {
            ...room,
            activeSessions: room.activeSessions.map((session) =>
                session.sessionId === owner.sessionId ? { ...session, expiresAtEpochMs: ownerLeaseEndMs } : session
            )
        };
    }

    snapshot(): GroupSnapshot {
        return this.room;
    }

    renewSession(renewed: { readonly sessionId: string; readonly expiresAtEpochMs: number; }): void {
        this.room = {
            ...this.room,
            activeSessions: this.room.activeSessions.map((session) =>
                session.sessionId === renewed.sessionId ? { ...session, expiresAtEpochMs: renewed.expiresAtEpochMs } : session
            )
        };
    }

    setMetadata(metadata: ApiJsonObject): void {
        this.room = { ...this.room, group: { ...this.room.group, metadata } };
    }

    createRooms(seat: RoomDirectorSuccessionRuntime.Seat): RoomDirectorSuccessionRuntime.Dependencies['rooms'] {
        return {
            readDirector: async () => this.readView(),
            watchDirector: () => () => {},
            changeDirector: async (_room, command) => this.changeDirector(seat, command)
        };
    }

    private changeDirector(
        seat: RoomDirectorSuccessionRuntime.Seat,
        command: RoomDirectorSuccession.Command
    ): RoomDirectorOperations.View {
        const decoded = decodeRoomDirectorSuccessionCommand(command);
        this.sent.push(decoded);
        const decision = changeRoomDirectorSuccession({
            snapshot: this.room,
            actor: seat,
            command: decoded,
            nowEpochMs: this.nowMs
        });
        if ('rejectionCode' in decision) {
            throw new Error(decision.message);
        }
        this.setMetadata(decision.metadata);
        return this.readView();
    }

    private readView(): RoomDirectorOperations.View {
        const metadata = this.room.group.metadata;
        return {
            revision: this.sent.length,
            appointment: readRallarGroupDirectorAppointment(metadata) ?? null,
            succession: readRoomDirectorSuccession(metadata)
        };
    }
}

function createRuntime(
    room: FakeRoom,
    seat: RoomDirectorSuccessionRuntime.Seat,
    appointments: RallarGroupDirectorAppointment[]
): RoomDirectorSuccessionRuntime {
    return new RoomDirectorSuccessionRuntime({
        rooms: room.createRooms(seat),
        session: room,
        seat,
        policy,
        compareDeadline: (deadlineMs) => room.nowMs >= deadlineMs ? 'at-or-after' : 'before',
        appointed: (director) => appointments.push(director)
    });
}

/** Reads the room and sends what the seat may send at the room's current time; answers the appointments it saw. */
async function claimAs(room: FakeRoom, seat: RoomDirectorSuccessionRuntime.Seat): Promise<RallarGroupDirectorAppointment[]> {
    const appointments: RallarGroupDirectorAppointment[] = [];
    await createRuntime(room, seat, appointments).refresh(new AbortController().signal);
    return appointments;
}

async function createOpenedRoom(): Promise<FakeRoom> {
    const room = new FakeRoom();
    await claimAs(room, owner);
    room.sent.length = 0;
    return room;
}

describe('room director succession', () => {
    it('opens an empty room under its owner, configuring the policy first, and leaves it to the owner', async () => {
        const room = new FakeRoom();
        expect(await claimAs(room, guest)).toEqual([]);
        expect(room.sent).toEqual([]);
        const appointments = await claimAs(room, owner);
        expect(room.sent.map((command) => command.operation)).toEqual(['configure', 'appoint']);
        expect(appointments).toMatchObject([{ principalId: 'owner', sessionId: 'owner', epoch: 1 }]);
        expect(readRoomDirectorSuccession(room.room.group.metadata)).toMatchObject({
            reconnectWindowMs: 5_000,
            deputyPrincipalId: null,
            directorLeaseExpiresAtEpochMs: ownerLeaseEndMs,
            loss: null
        });
    });

    it('holds a lost director seat through the reconnect window, then lets a guest claim it', async () => {
        const room = await createOpenedRoom();
        for (const nowMs of [ownerLeaseEndMs - 1, reconnectUntilMs - 1]) {
            room.nowMs = nowMs;
            expect(await claimAs(room, guest)).toMatchObject([{ principalId: 'owner', epoch: 1 }]);
        }
        room.nowMs = reconnectUntilMs;
        expect(await claimAs(room, guest)).toMatchObject([
            { principalId: 'owner', epoch: 1 },
            { principalId: 'guest', epoch: 2 }
        ]);
        expect(room.sent).toEqual([{ operation: 'claim-player', expectedDirectorEpoch: 1 }]);
    });

    // B5: a director that returns after its window with the same session re-claims the seat before a guest takes it.
    it('lets a director that returns after its reconnect window re-claim its own seat', async () => {
        const room = await createOpenedRoom();
        room.nowMs = reconnectUntilMs + 1_000;
        const renewed = { principalId: owner.principalId, sessionId: owner.sessionId, expiresAtEpochMs: 60_000 };
        room.renewSession(renewed);
        room.setMetadata(observeRoomDirectorPresence(room.room.group.metadata, renewed, room.nowMs));
        expect(readRoomDirectorSuccession(room.room.group.metadata)?.loss).toMatchObject({ directorEpoch: 1 });
        expect(await claimAs(room, owner)).toMatchObject([
            { principalId: 'owner', epoch: 1 },
            { principalId: 'owner', sessionId: 'owner', epoch: 2 }
        ]);
        expect(room.sent).toEqual([{ operation: 'claim-player', expectedDirectorEpoch: 1 }]);
    });

    it('lets the owner hand a directed room to another present seat in one appointment', async () => {
        const room = await createOpenedRoom();
        const appointments: RallarGroupDirectorAppointment[] = [];
        const view = (await createRuntime(room, owner, appointments).appoint(guest, new AbortController().signal)).right;
        expect(room.sent).toEqual([{
            operation: 'appoint',
            expectedDirectorEpoch: 1,
            targetPrincipalId: 'guest',
            targetSessionId: 'guest'
        }]);
        expect(view?.appointment).toMatchObject({ principalId: 'guest', sessionId: 'guest', epoch: 2 });
        expect(appointments).toMatchObject([{ epoch: 1 }, { principalId: 'guest', epoch: 2 }]);
    });

    it('configures the policy before handing over a room appointed without one, keeping its heartbeat TTL', async () => {
        const room = new FakeRoom();
        room.setMetadata({
            rallarDirector: toDirectorAppointment({
                sessionId: owner.sessionId,
                principalId: owner.principalId,
                epoch: 1,
                appointedAtEpochMs: openedAtMs,
                heartbeatTtlMs: 10_000
            })
        });
        const view = (await createRuntime(room, owner, []).appoint(guest, new AbortController().signal)).right;
        expect(room.sent.map((command) => command.operation)).toEqual(['configure', 'appoint']);
        expect(view?.appointment).toMatchObject({ sessionId: 'guest', epoch: 2, heartbeatTtlMs: 10_000 });
        expect(view?.succession).toMatchObject({ reconnectWindowMs: 5_000, loss: null });
    });

    it('answers an appointment the room refuses with its reason and the room it read back', async () => {
        const room = await createOpenedRoom();
        const appointments: RallarGroupDirectorAppointment[] = [];
        const refused = await createRuntime(room, guest, appointments).appoint(guest, new AbortController().signal);
        expect(refused.left).toMatchObject({
            reason: 'Only a room owner or an admin can appoint, and the present director a player.',
            view: { appointment: { sessionId: 'owner', epoch: 1 } }
        });
        expect(readRallarGroupDirectorAppointment(room.room.group.metadata)).toMatchObject({ sessionId: 'owner', epoch: 1 });
    });

    it('answers a claim the server refuses in its own words, leaving the lost seat to the room', async () => {
        const room = await createOpenedRoom();
        room.nowMs = reconnectUntilMs;
        const rooms = room.createRooms(guest);
        const runtime = new RoomDirectorSuccessionRuntime({
            rooms: {
                ...rooms,
                changeDirector: async () => {
                    throw new ApiHttpError(
                        'POST',
                        '/api/state/groups/room/director/appoint/requests/request-1',
                        400,
                        JSON.stringify({
                            type: 'api-mutation-failure',
                            version: 'canonical.v2',
                            code: 'group-mutation-rejected',
                            status: 400,
                            message: 'Forbidden: The room refused the claim.',
                            issues: null,
                            denial: null,
                            retry: null
                        })
                    );
                }
            },
            session: room,
            seat: guest,
            policy,
            compareDeadline: (deadlineMs) => room.nowMs >= deadlineMs ? 'at-or-after' : 'before',
            appointed: () => {}
        });
        const refused = await runtime.refresh(new AbortController().signal);
        expect(refused.left).toMatchObject({
            reason: 'The room refused the claim.',
            view: { appointment: { sessionId: 'owner', epoch: 1 } }
        });
    });

    it('lets an abort of the read-back propagate, since it is no answer from the room', async () => {
        const room = await createOpenedRoom();
        const controller = new AbortController();
        const rooms = room.createRooms(owner);
        const runtime = new RoomDirectorSuccessionRuntime({
            rooms: {
                ...rooms,
                readDirector: async (_room, options) => {
                    options?.signal?.throwIfAborted();
                    return await rooms.readDirector(room.roomRef, options);
                },
                changeDirector: async () => {
                    controller.abort(new Error('The page left the room.'));
                    throw new Error('aborted');
                }
            },
            session: room,
            seat: owner,
            policy,
            compareDeadline: () => 'before',
            appointed: () => {}
        });
        await expect(runtime.appoint(guest, controller.signal)).rejects.toThrow('The page left the room.');
    });
});
