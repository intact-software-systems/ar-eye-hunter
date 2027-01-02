import { EventWebPush } from '@shared-server/rallar-system/room-events/event-web-push.ts';
import { installRoomTurnAlerts } from '@shared-server/rallar-system/room-move-lists/turn-alerts/deliver-room-turn-alert.ts';
import { RoomTurnAlertService } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-service.ts';
import {
    ROOM_TURN_ALERTS_NAMESPACE,
    roomTurnAlertsStorageKey
} from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import type { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomTurnAlertChange } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { generateVAPIDKeys } from 'web-push';

import { createResourceInboxTestStorage } from '../../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { MOVE_LIST_ROOM, RoomMoveListFixture } from '../room-move-list-fixture.ts';

const deviceKey = generateVAPIDKeys().publicKey;

export function toDevice(name: string, auth = 'A'.repeat(22)): EventPushSubscription {
    return { endpoint: `https://web.push.apple.com/${name}`, p256dh: deviceKey, auth };
}

/** The row an enabling leaves behind, for a room whose players are not connected. */
export async function storeTurnAlertConsent(runtime: PSqlRuntimeStateRepository, roomRef: GroupRef, principalId: string): Promise<void> {
    await runtime.upsert({
        namespace: ROOM_TURN_ALERTS_NAMESPACE,
        key: roomTurnAlertsStorageKey(roomRef, principalId),
        value: JSON.stringify({ roomRef, principalId, devices: [{ principalId, revision: 1, subscription: toDevice(principalId) }] }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
}

export interface SentPush {
    readonly endpoint: string;
    readonly topic: string | null;
    readonly ttlSeconds: number;
}

/** A room of two players, Ada and Ben, a move list service, and a push provider that only records. */
export class RoomTurnAlertFixture {
    readonly room: RoomMoveListFixture;
    readonly sent: SentPush[] = [];
    readonly service: RoomTurnAlertService;
    /** What the provider does for the next requests; it accepts every later one. */
    readonly providerAnswers: (Response | Error)[] = [];
    private requests = 0;

    constructor(room: RoomMoveListFixture) {
        this.room = room;
        const dependencies = { appInbox: room.queue.inbox, groups: room.groups, turnAlerts: room.turnAlerts, nowEpochMs: Date.now };
        this.service = new RoomTurnAlertService(dependencies);
        installRoomTurnAlerts({
            ...dependencies,
            moveLists: room.moveLists,
            provider: new EventWebPush({ ...generateVAPIDKeys(), subject: 'mailto:alerts@example.com' }, async (endpoint, request) => {
                const headers = new Headers(request.headers);
                this.sent.push({ endpoint, topic: headers.get('topic'), ttlSeconds: Number(headers.get('ttl')) });
                const answer = this.providerAnswers.shift() ?? new Response(null, { status: 201 });
                if (answer instanceof Error) {
                    throw answer;
                }
                return answer;
            }, Date.now),
            database: room.storage.sql,
            outboxQueueReader: room.queue.outbox,
            retentionMs: 60_000
        });
    }

    async change(principalId: string, change: RoomTurnAlertChange): Promise<RoomTurnAlertChange.Outcome> {
        const requestId = `turn-alert-request-number-${++this.requests}`;
        const admitted = await this.service.change.enqueue({
            command: { roomRef: MOVE_LIST_ROOM, principalId, sessionId: principalId, requestId, change },
            traceId: requestId
        });
        await this.deliverCommands();
        const outcome = await admitted.right!.wait();
        if (outcome.right === undefined) {
            throw new Error(`Turn alert command failed: ${outcome.left!.code}`);
        }
        return outcome.right;
    }

    enable(principalId: string, device: EventPushSubscription = toDevice(principalId)) {
        return this.change(principalId, { action: 'enable', subscription: device });
    }

    /** Undefined as the number appends at the next place. */
    appendFor(principalId: string, expectedNumber: number | undefined, alertSeats: readonly number[]): Promise<RoomMoveListChange.Outcome> {
        const place = expectedNumber === undefined ? {} : { expectedNumber };
        return this.room.run(this.room.command(principalId, { action: 'append', listId: 'list-1', ...place, value: 'move', alertSeats }));
    }

    async deliverCommands(): Promise<void> {
        for (let delivery = 0; delivery < 3; delivery++) {
            await this.room.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        }
    }

    /** The queue claims rows by the database's clock, so what is due by the test's clock is made due there. */
    async deliverAlerts(): Promise<void> {
        await this.room.storage.sql`
            update resource_inbox set next_ts = now() at time zone 'UTC'
            where ri_type_id = ${EnqueuedType.APP_OUTBOX} and next_ts <= ${new Date(Date.now()).toISOString()}::timestamptz at time zone 'UTC'`;
        await this.room.queue.outbox.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
        await this.deliverCommands();
    }

    async readDevices(principalId: string): Promise<readonly string[]> {
        const stored = await this.room.turnAlerts.readPlayers(MOVE_LIST_ROOM, [principalId]);
        return stored.flatMap(({ value }) => value.devices.map(({ subscription }) => subscription.endpoint));
    }
}

export async function createRoomTurnAlertFixture(): Promise<RoomTurnAlertFixture> {
    const room = new RoomMoveListFixture(await createResourceInboxTestStorage('room_turn_alert', 4));
    await room.seedRoom({ ada: 'owner', ben: 'member', eve: 'spectator' });
    const fixture = new RoomTurnAlertFixture(room);
    room.queue.inbox.start();
    await room.open('ada');
    return fixture;
}
