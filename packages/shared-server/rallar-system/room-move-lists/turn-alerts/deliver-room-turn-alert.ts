import type { EventAlertConsent, EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { computeRoomMoveListResult } from '@shared/api/room-move-lists/compute-room-move-list-result.ts';
import { isAwayRoomPlayer } from '@shared/api/room-move-lists/present-room-players.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import { AppOutboxType } from '../../app-outbox/app-outbox-type.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../../app-outbox/install-durable-deadline.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { EventWebPush } from '../../room-events/event-web-push.ts';
import { registerPushDeviceRetirement } from '../../room-events/register-push-device-retirement.ts';
import type { GuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import { readRoomPresence, type RoomPresenceGroups, type RoomPresenceRead } from '../read-room-presence.ts';
import type { RoomMoveListRepository } from '../room-move-list-repository.ts';
import { computeDeviceRemoval } from './compute-room-turn-alert-mutation.ts';
import type { RoomTurnAlertRepository } from './room-turn-alert-repository.ts';
import type { StoredRoomTurnAlerts } from './room-turn-alert-storage.ts';
import {
    decodeRoomTurnAlert,
    ROOM_TURN_ALERT_TOPIC,
    roomTurnAlertRoute,
    type RoomTurnAlert
} from './room-turn-alert.ts';

export interface RoomTurnAlertDelivery {
    readonly groups: RoomPresenceGroups;
    readonly moveLists: Pick<RoomMoveListRepository, 'findList'>;
    readonly turnAlerts: Pick<RoomTurnAlertRepository, 'readPlayers'>;
    readonly provider: Pick<EventWebPush, 'sendTurn'>;
    readonly nowEpochMs: () => number;
}

/** What the server knows when the alert is due. */
interface RoomTurnAlertFacts {
    readonly nowEpochMs: number;
    readonly room: RoomPresenceRead | null;
    readonly list: RoomMoveListRecord | null;
    readonly consents: readonly StoredRoomTurnAlerts[];
}

/** Each provider call is a delivery attempt of its own, so each one decides again whether the player still waits. */
export function installRoomTurnAlerts(
    input: RoomTurnAlertDelivery & Omit<DurableDeadlineDelivery<RoomTurnAlert>, 'enqueue'> & {
        readonly appInbox: RallarServerAppInbox;
    }
): void {
    const retire = registerPushDeviceRetirement<RoomTurnAlert>({
        appInbox: input.appInbox,
        type: 'app:rallar-turn-alerts:retire-device',
        route: roomTurnAlertRoute,
        decode: decodeRoomTurnAlert,
        prepare: (alert) => prepareDeviceRemoval(alert, input.turnAlerts)
    });
    installDurableDeadline({
        ...input,
        typeId: AppOutboxType.ROOM_TURN_ALERT,
        topicId: ROOM_TURN_ALERT_TOPIC,
        route: roomTurnAlertRoute,
        decode: decodeRoomTurnAlert,
        enqueue: async (alert, traceId) => {
            if (await deliverRoomTurnAlert(alert, input) === 'gone') {
                await retire(alert, traceId);
            }
        }
    });
}

async function deliverRoomTurnAlert(
    alert: RoomTurnAlert,
    { groups, moveLists, turnAlerts, provider, nowEpochMs }: RoomTurnAlertDelivery
): Promise<'accepted' | 'gone' | 'not-sent'> {
    const { roomRef, principalId, listId, moveNumber } = alert;
    const [room, list, consents] = await Promise.all([
        readRoomPresence(groups, roomRef, nowEpochMs()),
        moveLists.findList(roomRef),
        turnAlerts.readPlayers(roomRef, [principalId])
    ]);
    const device = resolveAlertedDevice(alert, {
        nowEpochMs: nowEpochMs(),
        room,
        list: list?.value ?? null,
        consents: consents.map(({ value }) => value)
    });
    if (device === null) {
        return 'not-sent';
    }
    return await provider.sendTurn(device, {
        type: 'rallar-your-turn',
        room: roomRef,
        listId,
        moveNumber,
        tag: computeSha256CanonicalJson(encodeJsonWireValue({ roomRef, principalId })).slice(0, 32)
    }, alert.expiresAtEpochMs);
}

/** Null when the player must not be told: it is there, the game went on or ended, or the consent is another one now. */
function resolveAlertedDevice(
    alert: RoomTurnAlert,
    { nowEpochMs, room, list, consents }: RoomTurnAlertFacts
): EventPushSubscription | null {
    const waits = nowEpochMs < alert.expiresAtEpochMs &&
        room !== null && isAwayRoomPlayer(room.group.snapshot, alert.principalId, nowEpochMs) &&
        list !== null && isLastMove(alert, list) && computeRoomMoveListResult(list)?.status !== 'agreed';
    return waits
        ? consents.flatMap(({ devices }) => devices).find((device) => isAlertedConsent(alert, device))?.subscription ??
            null
        : null;
}

function isLastMove(alert: RoomTurnAlert, list: RoomMoveListRecord): boolean {
    return list.listId === alert.listId && list.openedAtEpochMs === alert.listOpenedAtEpochMs &&
        list.lastNumber === alert.moveNumber;
}

function isAlertedConsent(alert: RoomTurnAlert, device: EventAlertConsent): boolean {
    return device.principalId === alert.principalId && device.revision === alert.consentRevision;
}

async function prepareDeviceRemoval(
    alert: RoomTurnAlert,
    turnAlerts: RoomTurnAlertDelivery['turnAlerts']
): Promise<GuardedViewPublication | null> {
    const stored = await turnAlerts.readPlayers(alert.roomRef, [alert.principalId]);
    const removal = computeDeviceRemoval(stored.at(0), (device) => isAlertedConsent(alert, device));
    return removal && { storage: removal.storage, outbox: [] };
}
