import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { isNewerLine, type GuestLine } from './guest-line.ts';
import { resolveSender, type SenderRoom } from './resolve-sender.ts';
import type { ShowState } from './show-state.ts';

interface Arrival<T> {
    readonly shown: ShowState | undefined;
    readonly received: T;
    /** As the platform handed it over. */
    readonly message: Pick<RallarMessage, 'senderId' | 'raw'>;
}

interface ShowRoom extends SenderRoom {
    readonly group: GroupRef & Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
}

/** Only the host's newest state of this room. A guest on stage may send on the same topic, but never a state. */
export function acceptsShow({ shown, received, message }: Arrival<ShowState>, room: ShowRoom): boolean {
    return resolveSender(message, room) === room.group.ownerPrincipalId &&
        (shown === undefined || (shown.phase === 'live' && received.revision > shown.revision));
}

/**
 * Only the newest line of the guest on stage, and of this turn. Each page decides by the show it has, since the server
 * and the other devices let a line through until they know that the right to send is gone.
 */
export function acceptsGuestLine({ shown, received, message }: Arrival<GuestLine>, room: ShowRoom): boolean {
    return shown?.phase === 'live' && shown.scene.kind === 'guest' && shown.scene.turnId === received.turnId &&
        resolveSender(message, room) === shown.scene.principalId && isNewerLine(received.line, shown.scene);
}
