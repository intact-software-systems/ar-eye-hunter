import { describe, expect, it } from 'vitest';

import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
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

import { WorkshopSuccession } from '../../../../apps/dropworks/src/multiplayer/workshop-succession.ts';
import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const owner: WorkshopSuccession.Seat = { principalId: 'owner', sessionId: 'owner' };
const guest: WorkshopSuccession.Seat = { principalId: 'guest', sessionId: 'guest' };

const openedAtMs = 1_000;
const ownerLeaseEndMs = 15_000;
// Dropworks configures a 5-second reconnect window before it appoints its owner.
const reconnectUntilMs = ownerLeaseEndMs + 5_000;

/**
 * One workshop room whose director metadata the server rule changes: `changeDirector` decodes and judges a command
 * as the room service does, at the room's current time.
 */
class FakeRoom implements WorkshopSuccession.Session {
    readonly roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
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

    createRooms(seat: WorkshopSuccession.Seat): WorkshopSuccession.Dependencies['rooms'] {
        return {
            readDirector: async () => this.readView(),
            watchDirector: () => () => {},
            changeDirector: async (_room, command) => this.changeDirector(seat, command)
        };
    }

    private changeDirector(seat: WorkshopSuccession.Seat, command: RoomDirectorSuccession.Command): RoomDirectorOperations.View {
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

/** Reads the room and sends what the seat may send at the room's current time; answers the appointments it saw. */
async function claimAs(room: FakeRoom, seat: WorkshopSuccession.Seat): Promise<RallarGroupDirectorAppointment[]> {
    const appointments: RallarGroupDirectorAppointment[] = [];
    const succession = new WorkshopSuccession({
        rooms: room.createRooms(seat),
        session: room,
        seat,
        compareDeadline: (deadlineMs) => room.nowMs >= deadlineMs ? 'at-or-after' : 'before',
        appointed: (director) => appointments.push(director)
    });
    await succession.refresh(new AbortController().signal);
    return appointments;
}

async function createWorkshop(): Promise<FakeRoom> {
    const room = new FakeRoom();
    await claimAs(room, owner);
    room.sent.length = 0;
    return room;
}

describe('Dropworks workshop succession', () => {
    it('opens an empty room under its owner, configuring the workshop windows first, and leaves it to the owner', async () => {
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

    it('holds a lost host seat through the workshop reconnect window, then lets a guest claim it', async () => {
        const room = await createWorkshop();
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

    // B5: a host that returns after its window with the same session re-claims the seat before a guest takes it.
    it('lets a host that returns after its reconnect window re-claim its own seat', async () => {
        const room = await createWorkshop();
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
});
