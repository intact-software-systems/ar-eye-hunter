import { useEffect, useState } from 'react';

import { isStandalone } from '@shared-web/browser/app-install/app-install-prompt.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { readCourtAlertPublicKey } from '@shared-web/browser/rooms/events/court-ready-notifications.ts';
import { enableRoomTurnAlerts } from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { readAlertDevice, type AlertDevice } from '../../install/alert-device.ts';
import { alertSupport } from '../../install/alert-support.ts';
import type { TableRoom } from '../../table-room.ts';
import { openTurnAlertRooms, rememberTurnAlerts } from './turn-alert-rooms.ts';
import { turnOffTurnAlerts } from './withdraw-turn-alerts.ts';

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
    | 'saving'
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

interface TurnAlertDevice extends Pick<AlertDevice, 'manager'> {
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
                setAlerts((current) =>
                    ['blocked', 'off'].includes(current.state) ? { ...current, state: toIdleState() } : current
                );
            }
        }, { signal });
        return () => lifetime.abort();
    }, [roomRef]);

    return {
        state,
        isGuest: temporary !== undefined,
        enable: () => {
            if (device) {
                show('saving');
                void requestTurnAlerts(roomRef, device).then(show);
            }
        },
        disable: () => {
            show('saving');
            void turnOffTurnAlerts(roomRef.groupId).then(toIdleState, () => 'disable-failed' as const).then(show);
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
    const isOn = await openTurnAlertRooms().then((rooms) => rooms.get(roomRef.groupId)).catch(() => undefined) !==
        undefined;
    const { manager, publicKey } = found;
    if (publicKey === undefined) {
        // The player can still turn off what a working server allowed earlier.
        return { state: isOn ? 'on' : 'unavailable', device: undefined };
    }
    const device = { manager, publicKey };
    // The browser can have changed the address of the device since then. Enabling again brings the new one.
    return isOn && Notification.permission === 'granted'
        ? { state: await requestTurnAlerts(roomRef, device), device }
        : { state: toIdleState(), device };
}

function toIdleState(): TurnAlertState {
    return Notification.permission === 'denied' ? 'blocked' : 'off';
}

/** The browser's question for the permission comes before any waiting, because only a tap allows it. */
async function requestTurnAlerts(roomRef: GroupRef, device: TurnAlertDevice): Promise<TurnAlertState> {
    try {
        const principalId = rallar.session()?.clientId;
        const answer = await enableRoomTurnAlerts(rallar, roomRef, {
            manager: device.manager,
            applicationServerKey: device.publicKey,
            requestId: crypto.randomUUID()
        });
        if (answer.status === 'denied') {
            return toIdleState();
        }
        if (answer.status === 'refused') {
            return answer.code === 'too-many-devices' ? answer.code : 'enable-failed';
        }
        if (principalId !== undefined) {
            await rememberTurnAlerts(roomRef.groupId, principalId);
        }
        return 'on';
    }
    catch {
        return 'enable-failed';
    }
}

/** Only the browsers of an iPhone or iPad say whether the page runs from the Home Screen. */
function isBrowserOnIphone(): boolean {
    return 'standalone' in navigator && !isStandalone() && !('PushManager' in window);
}
