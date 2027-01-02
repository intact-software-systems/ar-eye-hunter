import { useEffect, useState } from 'react';

import { isStandalone } from '@shared-web/browser/app-install/app-install-prompt.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { readCourtAlertPublicKey } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';
import {
    enableRoomTurnAlerts,
    type RoomTurnAlerts
} from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { readAlertDevice, type AlertDevice } from '../../install/alert-device.ts';
import { alertSupport } from '../../install/alert-support.ts';
import type { TableRoom } from '../../table-room.ts';
import { hasTurnAlerts, rememberTurnAlerts } from './turn-alert-rooms.ts';
import { forgetTurnAlerts, turnOffTurnAlerts } from './withdraw-turn-alerts.ts';

/**
 * `unavailable`: nothing is offered, because the server sends no notifications or this browser cannot open them.
 * `needs-home-screen`: an iPhone or iPad allows notifications only to an app on the Home Screen. `blocked`: the player
 * refused notifications for the whole site.
 */
export type TurnAlertState =
    | 'unavailable'
    | 'needs-home-screen'
    | 'blocked'
    | 'off'
    | 'on'
    | 'turning-on'
    | 'turning-off'
    | 'enable-failed'
    | 'disable-failed'
    | 'too-many-devices';

export interface TurnAlerts {
    readonly state: TurnAlertState;
    /** A guest's seat stays in this browser. A new app on the Home Screen does not have it. */
    readonly isGuest: boolean;
    /** Asks for the permission, so it runs from a tap. */
    enable(): void;
    disable(): void;
}

interface PreparedAlerts {
    readonly state: TurnAlertState;
    /** Undefined when this device cannot turn the notifications on. */
    readonly device: TurnAlertDevice | undefined;
}

interface TurnAlertDevice extends Pick<AlertDevice, 'manager' | 'subscribed'> {
    readonly publicKey: string;
}

export function useTurnAlerts({ room: { roomRef }, temporary }: TableRoom): TurnAlerts {
    const [{ state, device }, setAlerts] = useState<PreparedAlerts>({ state: 'unavailable', device: undefined });
    const show = (next: TurnAlertState) => setAlerts((current) => ({ ...current, state: next }));
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        void prepareTurnAlerts(roomRef, signal).then((prepared) => {
            if (!signal.aborted) {
                setAlerts(prepared);
            }
        }).catch(() => {
            // Without an answer nothing is offered, and the game goes on.
        });
        // The player can come back from the settings, where the permission changed.
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) {
                setAlerts((current) => ({ ...current, state: toReturnedState(current) }));
            }
        }, { signal });
        return () => lifetime.abort();
    }, [roomRef]);

    return {
        state,
        isGuest: temporary !== undefined,
        enable: () => {
            if (device) {
                show('turning-on');
                void requestTurnAlerts(roomRef, device).then(show);
            }
        },
        disable: () => {
            show('turning-off');
            void turnOffTurnAlerts(roomRef.groupId)
                .then(() => toIdleState(device), () => 'disable-failed' as const)
                .then(show);
        }
    };
}

async function prepareTurnAlerts(roomRef: GroupRef, signal: AbortSignal): Promise<PreparedAlerts> {
    if (isBrowserOnIphone()) {
        const publicKey = await readCourtAlertPublicKey(signal);
        return { state: publicKey === null ? 'unavailable' : 'needs-home-screen', device: undefined };
    }
    const found = await readAlertDevice(alertSupport.turn, signal);
    if (!found) {
        return { state: 'unavailable', device: undefined };
    }
    const isOn = await hasTurnAlerts(roomRef.groupId, rallar.session()?.clientId);
    const { manager, subscribed, publicKey } = found;
    if (publicKey === undefined) {
        // The player can still turn off what a working server allowed earlier.
        return { state: isOn ? 'on' : 'unavailable', device: undefined };
    }
    const device = { manager, subscribed, publicKey };
    // The browser can have changed the address of the device since then. Enabling again brings the new one.
    return isOn && Notification.permission === 'granted'
        ? { state: await renewTurnAlerts(roomRef, device), device }
        : { state: toIdleState(device), device };
}

/** Without a device the player can only turn off what is on. */
function toIdleState(device: TurnAlertDevice | undefined): TurnAlertState {
    if (!device) {
        return 'unavailable';
    }
    return Notification.permission === 'denied' ? 'blocked' : 'off';
}

function toReturnedState({ state, device }: PreparedAlerts): TurnAlertState {
    const isIdle = state === 'blocked' || state === 'off' || (state === 'on' && Notification.permission !== 'granted');
    return isIdle ? toIdleState(device) : state;
}

/**
 * Nobody asked for this now, so a failure changes nothing while the browser has an address for notifications. Without
 * one none can arrive.
 */
async function renewTurnAlerts(roomRef: GroupRef, device: TurnAlertDevice): Promise<TurnAlertState> {
    const answer = await enableDevice(roomRef, device).catch(() => undefined);
    if (answer?.status === 'refused' && answer.code === 'too-many-devices') {
        await forgetTurnAlerts(roomRef.groupId);
        return answer.code;
    }
    return answer?.status === 'enabled' || device.subscribed ? 'on' : 'enable-failed';
}

async function enableDevice(roomRef: GroupRef, device: TurnAlertDevice): Promise<RoomTurnAlerts.Enabled> {
    return await enableRoomTurnAlerts(rallar, roomRef, {
        manager: device.manager,
        applicationServerKey: device.publicKey,
        requestId: crypto.randomUUID()
    });
}

/**
 * The page remembers the notifications before it asks the server, because a lost answer can have turned them on. The
 * browser's question for the permission still comes before any waiting, because only a tap allows it.
 */
async function requestTurnAlerts(roomRef: GroupRef, device: TurnAlertDevice): Promise<TurnAlertState> {
    try {
        const principalId = rallar.session()?.clientId;
        const remembered = principalId !== undefined && rememberTurnAlerts(roomRef.groupId, principalId);
        const answer = await enableDevice(roomRef, device);
        await remembered;
        if (answer.status === 'enabled') {
            return 'on';
        }
        if (answer.status === 'refused' && answer.code === 'not-present-player') {
            // An earlier try whose answer was lost can have turned them on.
            return 'enable-failed';
        }
        await forgetTurnAlerts(roomRef.groupId);
        return answer.status === 'denied' ? toIdleState(device) : 'too-many-devices';
    }
    catch {
        return 'enable-failed';
    }
}

/** Only the browsers of an iPhone or iPad say whether the page runs from the Home Screen. */
function isBrowserOnIphone(): boolean {
    return 'standalone' in navigator && !isStandalone() && !('PushManager' in window);
}
