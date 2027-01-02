import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import type { RoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupMember, GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAuditStampFixture, createGroupSnapshotFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { toCourtRoomSnapshot } from '../../../shared/to-court-room-snapshot.ts';
import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createSqlServerAppInbox, type SqlServerAppInboxTestRuntime } from '../../rallar-server/create-test-server-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { storeCourtEvent } from '../room-events/store-court-event.ts';

export const MOVE_LIST_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

export const SESSION_LEASE_MS = 60_000;

/** One stored room. Principals join in the given order; each has one live session of the same name. */
export class RoomMoveListFixture {
    readonly storage: ResourceInboxTestStorage;
    readonly runtime: PSqlRuntimeStateRepository;
    readonly groups: GroupStateRepository;
    readonly moveLists: RoomMoveListRepository;
    readonly turnAlerts: RoomTurnAlertRepository;
    readonly queue: SqlServerAppInboxTestRuntime;
    readonly service: RoomMoveListService;
    private requests = 0;

    constructor(storage: ResourceInboxTestStorage) {
        this.storage = storage;
        this.runtime = new PSqlRuntimeStateRepository(storage.sql);
        this.groups = new GroupStateRepository(this.runtime, new PSqlGroupStateEventRepository(storage.sql));
        this.moveLists = new RoomMoveListRepository(this.runtime);
        this.turnAlerts = new RoomTurnAlertRepository(this.runtime);
        this.queue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: Date.now });
        this.service = new RoomMoveListService({
            appInbox: this.queue.inbox,
            groups: this.groups,
            moveLists: this.moveLists,
            turnAlerts: this.turnAlerts,
            nowEpochMs: Date.now
        }, { serviceId: 'move-list-test', finishedRetentionMs: 60_000 });
    }

    async seedRoom(roles: Readonly<Record<string, GroupMember['role']>>): Promise<void> {
        const snapshot = createGroupSnapshotFixture({ ...MOVE_LIST_ROOM, sessionIds: Object.keys(roles) });
        await this.putRoom({ ...snapshot, members: snapshot.members.map((member) => ({ ...member, role: roles[member.principalId] })) });
    }

    /** Makes the seeded room the court room of an event, with a seat for each of its members. */
    async seedCourt(): Promise<void> {
        const court = toCourtRoomSnapshot((await this.groups.readSnapshot(MOVE_LIST_ROOM))!);
        await storeCourtEvent(this, court.group);
        await this.putRoom({ ...court, activeSessions: [] });
    }

    private async putRoom(snapshot: GroupSnapshot): Promise<void> {
        await this.groups.putGroup(snapshot.group);
        for (const [index, member] of snapshot.members.entries()) {
            await this.groups.putMember({ ...member, joined: createAuditStampFixture(index + 1, member.principalId) } as GroupMember);
        }
        for (const session of snapshot.activeSessions) {
            await this.admit(session);
        }
    }

    /** Renews the stored session of this principal as a heartbeat does, or ends it. */
    async setPresent(sessionId: string, present: boolean): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...MOVE_LIST_ROOM, sessionId }))!;
        const now = Date.now();
        await this.groups.putPresenceSession(
            present
                ? { ...session, lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + SESSION_LEASE_MS }
                : { ...session, expiresAtEpochMs: now - 1 }
        );
    }

    /** The player's browser comes back as another session, and nothing ends the earlier one. */
    async reconnect(principalId: string, sessionId: string): Promise<void> {
        const session = (await this.groups.findPresenceSession({ ...MOVE_LIST_ROOM, sessionId: principalId }))!;
        const { entry, value: admission } = (await this.groups.findPresenceAdmissionEntry({ ...MOVE_LIST_ROOM, principalId }))!;
        const now = Date.now();
        const generation = { sessionId, generationId: `generation-${sessionId}`, generationVersion: now, connectedAtEpochMs: now };
        await this.groups.putPresenceSession({ ...session, ...generation, lastHeartbeatAtEpochMs: now, expiresAtEpochMs: now + SESSION_LEASE_MS });
        await this.groups.updatePresenceAdmission(
            { ...admission, admittedSessions: [...admission.admittedSessions, generation], updatedAtEpochMs: now },
            entry.revision
        );
    }

    private async admit(session: GroupPresenceSession): Promise<void> {
        const { sessionId, generationId, generationVersion, connectedAtEpochMs, principalId } = session;
        await this.groups.putPresenceSession({ ...session, lastHeartbeatAtEpochMs: Date.now(), expiresAtEpochMs: Date.now() + SESSION_LEASE_MS });
        await this.groups.insertPresenceAdmission({
            ...MOVE_LIST_ROOM,
            principalId,
            admittedSessions: [{ sessionId, generationId, generationVersion, connectedAtEpochMs }],
            updatedAtEpochMs: 1
        });
    }

    async leave(principalId: string): Promise<void> {
        const [group, member] = await Promise.all([
            this.groups.findGroup(MOVE_LIST_ROOM),
            this.groups.findMember({ ...MOVE_LIST_ROOM, principalId })
        ]);
        await this.groups.putGroup({ ...group!, activeMemberCount: group!.activeMemberCount - 1, rosterVersion: group!.rosterVersion + 1 });
        await this.groups.putMember({ ...member!, status: 'left', left: createAuditStampFixture(9, principalId) } as GroupMember);
    }

    command(principalId: string, change: RoomMoveListChange, requestId = `move-list-request-number-${++this.requests}`): RoomMoveListCommand {
        return { roomRef: MOVE_LIST_ROOM, principalId, sessionId: principalId, requestId, change };
    }

    /** Admits and delivers until the command has its committed outcome, so a lost race is redelivered. */
    async run(command: RoomMoveListCommand): Promise<RoomMoveListChange.Outcome> {
        const admitted = await this.service.change.enqueue({ command, traceId: command.requestId });
        if (admitted.right === undefined) {
            throw new Error(`Move list command refused at admission: ${admitted.left!.code}`);
        }
        for (let delivery = 0; delivery < 3; delivery++) {
            await this.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        }
        const outcome = await admitted.right.wait();
        if (outcome.right === undefined) {
            throw new Error(`Move list command failed: ${outcome.left!.code}`);
        }
        return outcome.right;
    }

    open(principalId: string, listId = 'list-1', rulesId = 'rules@1') {
        return this.run(this.command(principalId, { action: 'open', listId, rulesId }));
    }

    append(principalId: string, expectedNumber: number, value: ApiJsonValue = { step: expectedNumber }) {
        return this.run(this.command(principalId, { action: 'append', listId: 'list-1', expectedNumber, value }));
    }

    report(principalId: string, lastNumber: number, value: ApiJsonValue) {
        return this.run(this.command(principalId, { action: 'report', listId: 'list-1', lastNumber, value }));
    }
}

export async function createRoomMoveListFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomMoveListFixture> {
    const fixture = new RoomMoveListFixture(await createResourceInboxTestStorage('room_move_list', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
