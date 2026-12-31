import { toGroupSnapshotFromDeltaEnvelope } from '@shared-web/browser/state-cache/group-state-delta-application.ts';
import type { GroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { PageRecording } from './page-recording.ts';
import type { RoomCheck } from './page-replay.ts';

export interface ServerRoom {
    readonly atMs: number;
    readonly room: GroupSnapshot;
}

export interface ServerRooms {
    readonly rooms: readonly ServerRoom[];
    readonly check: RoomCheck;
}

/**
 * The room as the server had it after each change that the page heard of: a page that is behind asks for it. Put together
 * by the product's own function, since a page takes no room at a revision it has that differs from its own, not even in
 * the order. Each room that the bench's server did send afterwards checks it.
 */
export function computeServerRooms({ notes }: PageRecording): ServerRooms {
    const rooms: ServerRoom[] = [];
    const check: RoomCheck = { put: 0, gaps: 0, checked: 0, wrong: 0 };
    for (const note of notes) {
        const last = rooms.at(-1)?.room;
        if (note.kind === 'answer' && note.body.startsWith('{"causalRevision"')) {
            const room = JSON.parse(note.body) as GroupSnapshot;
            if (JSON.stringify(room.causalRevision) === JSON.stringify(last?.causalRevision)) {
                check.checked += 1;
                check.wrong += toLastingContent(room) === toLastingContent(last!) ? 0 : 1;
            }
            rooms.push({ atMs: note.atMs, room });
        }
        else if (
            last !== undefined && note.kind === 'socket-in' && note.text.includes('"typeId":"group-state.event"')
        ) {
            const change = toGroupStateChange(note.text);
            if (isOlder(change, last)) {
                continue;
            }
            const { right: room } = toGroupSnapshotFromDeltaEnvelope(last, change);
            if (room === undefined) {
                check.gaps += 1;
                continue;
            }
            check.put += 1;
            rooms.push({ atMs: note.atMs, room });
        }
    }
    return { rooms, check };
}

function toGroupStateChange(text: string): GroupStateDeltaEnvelope {
    const { payload } = JSON.parse(text) as { readonly payload: { readonly resource: string; }; };
    return JSON.parse(payload.resource) as GroupStateDeltaEnvelope;
}

function isOlder({ resultingCausalRevision }: GroupStateDeltaEnvelope, { causalRevision }: GroupSnapshot): boolean {
    return resultingCausalRevision.groupRevision < causalRevision.groupRevision ||
        resultingCausalRevision.presenceRevision < causalRevision.presenceRevision;
}

/** Without the heartbeats' times, which the changes do not tell. */
function toLastingContent(room: GroupSnapshot): string {
    return JSON.stringify(
        room,
        (key, value) => key === 'lastHeartbeatAtEpochMs' || key === 'expiresAtEpochMs' ? 0 : value
    );
}
