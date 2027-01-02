import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import { notifyListener } from '../../messages/rallar-listener-delivery.ts';
import { hasOwnRoomReport } from './has-own-room-report.ts';
import { isSameRoomMoveList } from './is-same-room-move-list.ts';
import { readRoomMoveListPage } from './room-move-list-http-api.ts';
import type { RoomMoveListPlace } from './room-move-list-place.ts';
import type { ServerRoomMoveList } from './server-room-move-list.ts';

/** The notice of a change comes after its answer, so a page waits for it before it reads the list without one. */
const NOTICE_WAIT_MS = 1_000;

/** What the server decided about one change of this page. */
export interface RoomMoveListAnswer {
    readonly change: RoomMoveListChange;
    readonly outcome: RoomMoveListChange.Outcome;
}

export interface WatchRoomMoveListInput {
    readonly browser: ServerRoomMoveList.Browser;
    readonly room: GroupRef;
    readonly listener: (update: RoomMoveListPlace.Update) => void;
    readonly signal: AbortSignal | undefined;
    /** Calls the listener with each answer to this page until the returned function is called. */
    readonly onAnswer: (listener: (answer: RoomMoveListAnswer) => void) => () => void;
}

/**
 * Reads what is missing at the start, on each notice, after a recovery and after an answer that the list read so far does
 * not show, because its notice can be lost. A quiet list costs no request.
 */
export function watchRoomMoveList({ browser, room, listener, signal, onAnswer }: WatchRoomMoveListInput): () => void {
    signal?.throwIfAborted();
    let last: RoomMoveListPlace.Update = toUpdate(null, null);
    let view: RoomMoveList.Read | null = null;
    let known: RoomMoveList | null = null;
    const resource = createRoomMoveListResource(browser, room, () => known);
    const unsubscribe = resource.onChange((state) => {
        if (state.view !== null && state.view === view) {
            return;
        }
        view = state.view;
        known = view ? view.list : known;
        const update = toUpdate(view, state.error);
        if (!isRepeated(last, update)) {
            last = update;
            notifyListener(listener, update);
        }
    });
    // A wait that ends after the watch stopped asks for nothing: a stopped resource reads no more.
    const stopAnswers = onAnswer((answer) => {
        createDefaultTimers().schedule(() => {
            if (!isAnswerShown(known, browser.session()?.clientId, answer)) {
                void resource.refresh();
            }
        }, NOTICE_WAIT_MS);
    });
    function dispose(): void {
        signal?.removeEventListener('abort', dispose);
        stopAnswers();
        unsubscribe();
        resource.stop();
    }
    signal?.addEventListener('abort', dispose, { once: true });
    void resource.start();
    return dispose;
}

/** `getKnown` answers the list whose moves were delivered so far: a read starts after them. */
function createRoomMoveListResource(
    browser: ServerRoomMoveList.Browser,
    room: GroupRef,
    getKnown: () => RoomMoveList | null
): AuthenticatedResource<RoomMoveList.Read, never> {
    return new AuthenticatedResource<RoomMoveList.Read, never>({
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
                getKnown(),
                (fromNumber) => readRoomMoveListPage({ room, fromNumber, session, signal: readSignal })
            )
    });
}

function toUpdate(view: RoomMoveList.Read | null, error: string | null): RoomMoveListPlace.Update {
    return view
        ? { status: 'current', place: 'server', ...view }
        : { status: 'stale', place: 'server', error, hostReturnsByEpochMs: null };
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
        const replaced = list !== null && !isSameRoomMoveList(list, page.list);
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
    browser: ServerRoomMoveList.Browser,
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

/** Whether the list read so far has what the answer tells about it. */
function isAnswerShown(
    known: RoomMoveList | null,
    principalId: PrincipalId | undefined,
    { change, outcome }: RoomMoveListAnswer
): boolean {
    switch (outcome.status) {
        case 'opened':
            return known !== null && isSameRoomMoveList(known, outcome.list);
        case 'appended':
            return known?.listId === change.listId && known.lastNumber >= outcome.move.number;
        case 'reported':
            return isOwnReportShown(known, principalId, change);
        case 'refused':
            return isRefusalShown(known, principalId, { change, code: outcome.code });
    }
}

interface RefusedChange {
    readonly change: RoomMoveListChange;
    readonly code: RoomMoveListChange.Refusal;
}

/** Whether the list read so far has what the change was refused for; most refusals are not about the list. */
function isRefusalShown(
    known: RoomMoveList | null,
    principalId: PrincipalId | undefined,
    { change, code }: RefusedChange
): boolean {
    switch (code) {
        case 'number-conflict':
            return isLaterMoveShown(known, change);
        case 'rules-differ':
            return known?.listId === change.listId;
        case 'already-reported':
            return isOwnReportShown(known, principalId, change);
        case 'result-final':
            return known?.listId === change.listId && known.result?.status === 'agreed';
        case 'list-unavailable':
            return known?.listId !== change.listId;
        // Another page of this player passed, and the list read so far may not have it.
        case 'pass-closed':
            return false;
        case 'list-in-use':
            return known !== null && known.listId !== change.listId && known.result === null;
        default:
            return true;
    }
}

/** A later move removed the reports before it. */
function isOwnReportShown(
    known: RoomMoveList | null,
    principalId: PrincipalId | undefined,
    change: RoomMoveListChange
): boolean {
    return isLaterMoveShown(known, change) ||
        known?.listId === change.listId && hasOwnRoomReport(known, principalId);
}

function isLaterMoveShown(known: RoomMoveList | null, change: RoomMoveListChange): boolean {
    return known?.listId === change.listId && known.lastNumber > toPreviousNumber(change);
}

/** The number of the last move that the page knew when it asked for the change; 0 when the change does not say. */
function toPreviousNumber(change: RoomMoveListChange): number {
    switch (change.action) {
        case 'open':
        case 'pass':
            return 0;
        case 'append':
            return (change.expectedNumber ?? 1) - 1;
        case 'deal':
            return change.expectedNumber - 1;
        case 'report':
            return change.lastNumber;
    }
}

/** A recovery that found nothing new, or a second failure in a row, tells the listener nothing. */
function isRepeated(last: RoomMoveListPlace.Update, next: RoomMoveListPlace.Update): boolean {
    return last.status === 'current' && next.status === 'current'
        ? next.moves.length === 0 && jsonEquals(last.list, next.list)
        : jsonEquals(last, next);
}
