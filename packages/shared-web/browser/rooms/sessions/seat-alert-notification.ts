import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { decodeSeatAlertMessage } from '@shared/api/group-sessions/seat-alert-message.ts';
import { toRoomEntryUrl } from '../entry/rallar-room-entry.ts';

/** A notification opens the canonical booking preview, including after expiry or transfer. */
export function seatAlertNotification(scope: string, value: ApiJsonValue) {
    const message = decodeSeatAlertMessage(value);
    const url = toRoomEntryUrl(scope, { intent: 'preview-session', roomRef: message.room, participation: 'player', joinCode: null }).right;
    if (!url) throw new TypeError('Invalid scheduled seat notification scope.');
    const launch = new URL(url);
    launch.searchParams.set('seatAlert', JSON.stringify(message));
    const opening = message.type === 'rallar-standby-open';
    const title = opening ? 'Standby is open' : 'Your seat offer is ready';
    const body = opening ? 'Open the session to confirm you are available.' : 'Open the session to review your seat offer.';
    return { title, options: { body, tag: message.tag, data: message }, url: launch.href };
}


export function openedSeatOffer(location: URL, room: GroupRef): number | null {
    const raw = location.searchParams.get('seatAlert');
    if (!raw) return null;
    try {
        const message = decodeSeatAlertMessage(JSON.parse(raw));
        return message.type === 'rallar-seat-ready' && isSameGroupRef(room, message.room) ? message.offerRevision : null;
    } catch { return null; }
}
