import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeRoomTurnAlertOutcome,
    type RoomTurnAlertChange
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';

import { readApiBaseUrl } from '../../../api-client-config.ts';
import { sendApiHttpRequest } from '../../../api/send-api-http-request.ts';
import {
    requestDevicePushSubscription,
    type BrowserPushManager
} from '../../events/request-device-push-subscription.ts';
import { captureRoomSession, type RoomSessionFence } from '../../room-session-fence.ts';
import { toMoveListPath } from '../room-move-list-http-api.ts';

export namespace RoomTurnAlerts {
    /** What the alerts need of the browser object; the `rallar` object fits. */
    export interface Browser {
        session(): AuthSession | undefined;
    }

    export interface DisableInput {
        /** The push manager of the app's service worker registration. */
        readonly manager: Pick<BrowserPushManager, 'getSubscription'>;
        /** Reuse the same request ID to retry after a lost answer. */
        readonly requestId: string;
        readonly signal?: AbortSignal;
    }

    export interface EnableInput extends DisableInput {
        readonly manager: BrowserPushManager;
        /** The server's public key, from `readCourtAlertPublicKey`; that returns null when the server sends no alerts. */
        readonly applicationServerKey: string;
    }

    export type Enabled = { readonly status: 'enabled' | 'denied'; } | RoomTurnAlertChange.Refused;
}

/** Tells this player on this device when a move in the room waits for it. Call it directly from a tap. */
export async function enableRoomTurnAlerts(
    browser: RoomTurnAlerts.Browser,
    room: GroupRef,
    { manager, applicationServerKey, requestId, signal }: RoomTurnAlerts.EnableInput
): Promise<RoomTurnAlerts.Enabled> {
    const fence = captureRoomSession(() => requireSession(browser), signal);
    const subscription = await requestDevicePushSubscription(manager, applicationServerKey);
    if (subscription === null) {
        return { status: 'denied' };
    }
    fence.assertCurrent();
    const outcome = await changeRoomTurnAlert({ action: 'enable', subscription }, { room, requestId, signal, fence });
    if (outcome.status === 'disabled') {
        throw new Error('The room turn alert answered another change.');
    }
    return outcome;
}

/** Withdraws only this room's consent: other rooms and events may use the same device. */
export async function disableRoomTurnAlerts(
    browser: RoomTurnAlerts.Browser,
    room: GroupRef,
    { manager, requestId, signal }: RoomTurnAlerts.DisableInput
): Promise<{ readonly status: 'disabled'; }> {
    const fence = captureRoomSession(() => requireSession(browser), signal);
    const device = await manager.getSubscription();
    if (device === null) {
        return { status: 'disabled' };
    }
    fence.assertCurrent();
    const change = { action: 'disable', endpoint: device.endpoint } as const;
    const { status } = await changeRoomTurnAlert(change, { room, requestId, signal, fence });
    if (status !== 'disabled') {
        throw new Error('The room turn alert answered another change.');
    }
    return { status };
}

interface RoomTurnAlertRequest {
    readonly room: GroupRef;
    readonly requestId: string;
    readonly signal: AbortSignal | undefined;
    readonly fence: RoomSessionFence;
}

async function changeRoomTurnAlert(
    change: RoomTurnAlertChange,
    { room, requestId, signal, fence }: RoomTurnAlertRequest
): Promise<RoomTurnAlertChange.Outcome> {
    const answer = await sendApiHttpRequest<RoomTurnAlertChange, ApiJsonValue>({
        baseUrl: readApiBaseUrl(),
        path: toApiMutationRequestPath(`${toMoveListPath(room)}/turn-alerts`, requestId),
        method: 'POST',
        body: change,
        options: { authSession: fence.session, signal }
    });
    fence.assertCurrent();
    return decodeRoomTurnAlertOutcome(answer);
}

function requireSession(browser: RoomTurnAlerts.Browser): AuthSession {
    const session = browser.session();
    if (session === undefined) {
        throw new Error('Room turn alerts require an auth session.');
    }
    return session;
}
