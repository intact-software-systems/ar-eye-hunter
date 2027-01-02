import {
    openAlertWindow,
    type AlertClickBrowser,
    type AlertClickStorage
} from '@shared-web/browser/rooms/events/open-alert-window.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import {
    decodeRoomTurnAlertMessage,
    type RoomTurnAlertMessage
} from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-message.ts';

import { isTableRoom } from '../../table-participants.ts';

/** From the worker to the page that gets the tap: the table to open is in the storage. */
export const TURN_ALERT_OPENED = 'table:turn-alert-opened';
/** From the worker to every page: a page that shows the game can close the notification. */
export const TURN_ALERT_SHOWN = 'table:turn-alert-shown';
/** Names the table in the address of a new window. */
export const turnAlertFragment = 'turnAlert';

const clickCacheName = 'rallar-table-turn-alert';
const clickPath = '/.turn-alert-click';

export function isTurnAlert(message: { readonly type?: ApiJsonValue; } | null | undefined): boolean {
    return message?.type === 'rallar-your-turn';
}

/**
 * The message does not say why the friend's move waits for the player, so the words stay general: they stand for a turn, a
 * result, a resignation, and the offer or the acceptance of a rematch. Undefined for a room of another application.
 */
export function toTurnAlertNotification(value: RoomTurnAlertMessage) {
    const message = decodeRoomTurnAlertMessage(value);
    return isTableRoom(message.room)
        ? {
            title: 'Checkers',
            options: {
                body: 'Your friend has played. Open the game.',
                tag: message.tag,
                data: message
            } satisfies NotificationOptions
        }
        : undefined;
}

interface TurnAlertClickInput extends AlertClickBrowser {
    readonly message: RoomTurnAlertMessage;
}

export async function openTurnAlertClick(input: TurnAlertClickInput): Promise<void> {
    const { groupId } = decodeRoomTurnAlertMessage(input.message).room;
    const target = new URL('./', input.scope);
    target.hash = new URLSearchParams({ [turnAlertFragment]: groupId }).toString();
    await openAlertWindow(input, {
        target,
        signal: TURN_ALERT_OPENED,
        store: async (storage) => {
            await (await storage.open(clickCacheName)).put(clickPath, new Response(groupId));
        }
    });
}

/** The table of the last tap, once: of several open pages only one gets it. */
export async function takeTurnAlertClick(storage: AlertClickStorage): Promise<string | undefined> {
    const cache = await storage.open(clickCacheName);
    const groupId = await (await cache.match(clickPath))?.text();
    return groupId && await cache.delete(clickPath) ? groupId : undefined;
}
