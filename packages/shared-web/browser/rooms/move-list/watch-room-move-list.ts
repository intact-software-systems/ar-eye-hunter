import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import { notifyListener } from '../../messages/rallar-listener-delivery.ts';
import type { RallarRoomMoveList } from './rallar-room-move-list.ts';
import { readRoomMoveListPage } from './room-move-list-http-api.ts';

export interface WatchRoomMoveListInput {
    readonly browser: RallarRoomMoveList.Browser;
    readonly room: GroupRef;
    readonly listener: (update: RallarRoomMoveList.Update) => void;
    readonly signal: AbortSignal | undefined;
}

/** Reads what is missing at the start, on each notice and after a recovery. A quiet list costs no request. */
export function watchRoomMoveList({ browser, room, listener, signal }: WatchRoomMoveListInput): () => void {
    signal?.throwIfAborted();
    let last: RallarRoomMoveList.Update = { status: 'stale', error: null };
    let view: RoomMoveList.Read | null = null;
    let known: RoomMoveList | null = null;
    const resource = new AuthenticatedResource<RoomMoveList.Read, never>({
        auth: {
            session: () => browser.session(),
            onChange: (changed, options) => browser.auth.onChange(changed, options)
        },
        activity: new BrowserActivity(),
        timers: createDefaultTimers(),
        createId: () => crypto.randomUUID()
    }, {
        scope: { applicationId: room.applicationId, workspaceId: room.workspaceId },
        changeResult: 'read',
        subscribeRefresh: (changed) => subscribeRoomMoveListNotices(browser, room, changed)
    }, {
        read: ({ session, signal: readSignal }) =>
            readMovesSince(
                known,
                (fromNumber) => readRoomMoveListPage({ room, fromNumber, session, signal: readSignal })
            )
    });
    const unsubscribe = resource.onChange((state) => {
        if (state.view !== null && state.view === view) {
            return;
        }
        view = state.view;
        known = view ? view.list : known;
        const update: RallarRoomMoveList.Update = view
            ? { status: 'current', ...view }
            : { status: 'stale', error: state.error };
        if (!isRepeated(last, update)) {
            last = update;
            notifyListener(listener, update);
        }
    });
    function dispose(): void {
        signal?.removeEventListener('abort', dispose);
        unsubscribe();
        resource.stop();
    }
    signal?.addEventListener('abort', dispose, { once: true });
    void resource.start();
    return dispose;
}

/** Every page after the known moves. A replaced list is read from its first move. */
async function readMovesSince(
    known: RoomMoveList | null,
    readPage: (fromNumber: number) => Promise<RoomMoveList.Read>
): Promise<RoomMoveList.Read> {
    let list = known;
    let moves: RoomMoveList.Move[] = [];
    let fromNumber = (known?.lastNumber ?? 0) + 1;
    while (true) {
        const page = await readPage(fromNumber);
        if (page.list === null) {
            return { list: null, moves: [] };
        }
        const replaced = list !== null && !isSameList(list, page.list);
        list = page.list;
        if (replaced && fromNumber > 1) {
            moves = [];
            fromNumber = 1;
            continue;
        }
        moves.push(...page.moves);
        fromNumber += page.moves.length;
        if (fromNumber > page.list.lastNumber) {
            return { list, moves };
        }
        if (page.moves.length === 0) {
            throw new Error('The room move list names moves that it does not hold.');
        }
    }
}

function subscribeRoomMoveListNotices(
    browser: RallarRoomMoveList.Browser,
    room: GroupRef,
    changed: () => Promise<void>
): () => void {
    return subscribeViewInvalidations({
        browser,
        rooms: browser.rooms,
        scope: room,
        resource: 'room-move-list',
        changed(notice) {
            if (!notice || (notice.resource === 'room-move-list' && notice.groupId === room.groupId)) {
                void changed();
            }
        }
    });
}

function isSameList(left: RoomMoveList, right: RoomMoveList): boolean {
    return left.listId === right.listId && left.openedAtEpochMs === right.openedAtEpochMs;
}

/** A recovery that found nothing new, or a second failure in a row, tells the listener nothing. */
function isRepeated(last: RallarRoomMoveList.Update, next: RallarRoomMoveList.Update): boolean {
    return last.status === 'current' && next.status === 'current'
        ? next.moves.length === 0 && jsonEquals(last.list, next.list)
        : jsonEquals(last, next);
}
