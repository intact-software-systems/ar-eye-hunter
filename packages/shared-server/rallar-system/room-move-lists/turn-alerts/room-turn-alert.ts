import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';
import { decodeRoomMoveListId } from '@shared/api/room-move-lists/decode-room-move-list-id.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import type { Key } from '@shared/queuebox/ResourceEntry.ts';

import type { AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import { AppOutboxType } from '../../app-outbox/app-outbox-type.ts';
import { computeAppOutboxSignal } from '../../app-outbox/compute-app-outbox-signal.ts';
import { groupStateGroupStorageKey } from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { StoredRoomTurnAlerts } from './room-turn-alert-storage.ts';

/** How long after a move the server first looks whether its player is there or has moved already. */
export const ROOM_TURN_ALERT_DELAY_MS = 10_000;
/** How long after a move its notification may still reach a device that was switched off. */
export const ROOM_TURN_ALERT_LIFETIME_MS = 24 * 60 * 60 * 1_000;

export const ROOM_TURN_ALERT_TOPIC = 'room-move-list.turn-alert';

/** One alert about one move to one device. It names the consent and never the device's endpoint. */
export interface RoomTurnAlert {
    readonly roomRef: GroupRef;
    readonly listId: string;
    /** A room can open a list with an earlier id again. */
    readonly listOpenedAtEpochMs: number;
    readonly moveNumber: number;
    readonly principalId: PrincipalId;
    readonly consentRevision: number;
    readonly dueAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export function decodeRoomTurnAlert(value: unknown): RoomTurnAlert {
    const alert = requireRecord(value, 'Room turn alert');
    requireExactKeys(alert, [
        'roomRef',
        'listId',
        'listOpenedAtEpochMs',
        'moveNumber',
        'principalId',
        'consentRevision',
        'dueAtEpochMs',
        'expiresAtEpochMs'
    ], 'Room turn alert');
    requireEpoch(alert.listOpenedAtEpochMs, 'Alerted list opening');
    requirePositiveInteger(alert.moveNumber, 'Alerted move number');
    requireString(alert.principalId, 'Alerted player');
    requirePositiveInteger(alert.consentRevision, 'Alerted consent revision');
    requireEpoch(alert.dueAtEpochMs, 'Turn alert delivery time');
    requireEpoch(alert.expiresAtEpochMs, 'Turn alert expiry');
    return {
        roomRef: decodeExactGroupRef(alert.roomRef, 'Alerted room'),
        listId: decodeRoomMoveListId(alert.listId, 'Alerted list id'),
        listOpenedAtEpochMs: alert.listOpenedAtEpochMs,
        moveNumber: alert.moveNumber,
        principalId: alert.principalId,
        consentRevision: alert.consentRevision,
        dueAtEpochMs: alert.dueAtEpochMs,
        expiresAtEpochMs: alert.expiresAtEpochMs
    };
}

export function roomTurnAlertRoute(alert: RoomTurnAlert): Key {
    return toAppQueueKey({
        topicId: ROOM_TURN_ALERT_TOPIC,
        contextId: groupStateGroupStorageKey(alert.roomRef),
        resourceId: computeSha256CanonicalJson(decodeJsonWireValue(alert, 'Room turn alert'))
    });
}

export interface RoomTurnAlertSignalsInput {
    readonly list: RoomMoveListRecord;
    readonly move: RoomMoveList.Move;
    /** What the players of the alerted seats had consented to. */
    readonly consents: readonly StoredRoomTurnAlerts[];
    readonly serviceId: string;
    readonly traceId: string;
}

export function computeRoomTurnAlertSignals(
    { list, move, consents, serviceId, traceId }: RoomTurnAlertSignalsInput
): readonly AppOutboxInsert[] {
    return consents.flatMap(({ devices }) => devices).map(({ principalId, revision }) => {
        const alert: RoomTurnAlert = {
            roomRef: list.roomRef,
            listId: list.listId,
            listOpenedAtEpochMs: list.openedAtEpochMs,
            moveNumber: move.number,
            principalId,
            consentRevision: revision,
            dueAtEpochMs: move.acceptedAtEpochMs + ROOM_TURN_ALERT_DELAY_MS,
            expiresAtEpochMs: move.acceptedAtEpochMs + ROOM_TURN_ALERT_LIFETIME_MS
        };
        return computeAppOutboxSignal({
            ...roomTurnAlertRoute(alert),
            typeId: AppOutboxType.ROOM_TURN_ALERT,
            resource: JSON.stringify(alert),
            createdAtEpochMs: move.acceptedAtEpochMs,
            dueAtEpochMs: alert.dueAtEpochMs,
            expiresAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP,
            serviceId,
            traceId
        });
    });
}
