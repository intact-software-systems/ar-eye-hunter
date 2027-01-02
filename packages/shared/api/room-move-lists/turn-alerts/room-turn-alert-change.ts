import { requireExactKeys, requireOneOf, requireRecord } from '../../exact-object-decoding.ts';
import {
    decodeEventPushSubscription,
    decodePushEndpoint,
    type EventPushSubscription
} from '../../room-events/room-event-alerts.ts';

export namespace RoomTurnAlertChange {
    export interface Enable {
        readonly action: 'enable';
        readonly subscription: EventPushSubscription;
    }

    export interface Disable {
        readonly action: 'disable';
        readonly endpoint: EventPushSubscription['endpoint'];
    }

    export interface Refused {
        readonly status: 'refused';
        readonly code: typeof ROOM_TURN_ALERT_REFUSALS[number];
    }

    /** It never repeats the device's endpoint, which is personal data. */
    export type Outcome = { readonly status: 'enabled'; } | { readonly status: 'disabled'; } | Refused;
}

/** What a player decides about "your turn" alerts of one room on one device. */
export type RoomTurnAlertChange = RoomTurnAlertChange.Enable | RoomTurnAlertChange.Disable;

export const ROOM_TURN_ALERT_REFUSALS = ['not-present-player', 'too-many-devices'] as const;

export function decodeRoomTurnAlertChange(value: unknown): RoomTurnAlertChange {
    const change = requireRecord(value, 'Room turn alert change');
    const action = requireOneOf(change.action, ['enable', 'disable'], 'Room turn alert action');
    switch (action) {
        case 'enable':
            requireExactKeys(change, ['action', 'subscription'], 'Enabled room turn alert');
            return { action, subscription: decodeEventPushSubscription(change.subscription) };
        case 'disable':
            requireExactKeys(change, ['action', 'endpoint'], 'Disabled room turn alert');
            return { action, endpoint: decodePushEndpoint(change.endpoint) };
    }
}

export function decodeRoomTurnAlertOutcome(value: unknown): RoomTurnAlertChange.Outcome {
    const outcome = requireRecord(value, 'Room turn alert outcome');
    const status = requireOneOf(outcome.status, ['enabled', 'disabled', 'refused'], 'Room turn alert outcome status');
    if (status !== 'refused') {
        requireExactKeys(outcome, ['status'], 'Room turn alert outcome');
        return { status };
    }
    requireExactKeys(outcome, ['status', 'code'], 'Refused room turn alert change');
    return { status, code: requireOneOf(outcome.code, ROOM_TURN_ALERT_REFUSALS, 'Room turn alert refusal') };
}
