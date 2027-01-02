import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { RoomMoveListPlace } from '../room-move-list-place.ts';
import { findAcceptedRoomMove } from './find-accepted-room-move.ts';
import { findAcceptedRoomReport } from './find-accepted-room-report.ts';
import type { RoomMoveListLog } from './room-move-list-log.ts';

const FIRST_ATTEMPT_AGAIN_MS = 1_000;
const ANSWER_WAIT_MS = 15_000;

export namespace RoomMoveListRequests {
    export interface Request {
        readonly requestId: string;
        readonly change: RoomMoveListChange;
        /** Sends the change once more; `attempt` starts at one. */
        readonly attempt: (attempt: number) => void;
        readonly signal: AbortSignal | undefined;
    }

    export type Answer = RoomMoveListChange.Outcome | RoomMoveListPlace.Unanswered;

    export interface Pending {
        readonly change: RoomMoveListChange;
        readonly promise: Promise<Answer>;
        readonly settle: (answer: Answer) => void;
        readonly fail: (error: Error) => void;
        readonly attemptNow: () => void;
    }
}

/** This page's own changes until each is answered. A change is sent again under its request ID, so it counts once. */
export class RoomMoveListRequests {
    private readonly timers: Timers;
    private readonly pending = new Map<string, RoomMoveListRequests.Pending>();

    constructor(timers: Timers) {
        this.timers = timers;
    }

    /** A second call with a request ID that still waits joins the first. */
    run(request: RoomMoveListRequests.Request): Promise<RoomMoveListRequests.Answer> {
        request.signal?.throwIfAborted();
        const waiting = this.pending.get(request.requestId);
        if (waiting === undefined) {
            return this.start(request);
        }
        return jsonEquals(waiting.change, request.change) ? waiting.promise : Promise.reject(toReusedRequestError());
    }

    answer(requestId: string, outcome: RoomMoveListChange.Outcome | null): void {
        const pending = this.pending.get(requestId);
        if (outcome === null) {
            pending?.fail(toReusedRequestError());
        }
        else {
            pending?.settle(outcome);
        }
    }

    /** Answers what is in the list. An opening asks for the room's list of now, so only a list that `isCurrent` answers it. */
    answerAccepted(log: RoomMoveListLog | null, principalId: string, isCurrent: boolean): void {
        for (const [requestId, { change }] of [...this.pending]) {
            if (change.action === 'append') {
                const accepted = findAcceptedRoomMove(log, principalId, { requestId, change });
                if (accepted !== undefined) {
                    this.answer(requestId, jsonEquals(accepted.change, change) ? accepted.outcome : null);
                }
            }
            else if (change.action === 'report') {
                const accepted = findAcceptedRoomReport(log, principalId, change);
                if (accepted !== undefined) {
                    this.answer(requestId, accepted);
                }
            }
            else if (
                change.action === 'open' && isCurrent &&
                log?.list.listId === change.listId && log.list.rulesId === change.rulesId
            ) {
                this.answer(requestId, { status: 'opened', list: toRoomMoveList(log.list) });
            }
        }
    }

    /** A host became ready: the changes that wait need not wait longer. */
    attemptAll(): void {
        [...this.pending.values()].forEach(({ attemptNow }) => attemptNow());
    }

    stop(): void {
        [...this.pending.values()].forEach(({ settle }) => settle({ status: 'unanswered' }));
    }

    private start(
        { requestId, change, attempt, signal }: RoomMoveListRequests.Request
    ): Promise<RoomMoveListRequests.Answer> {
        const { promise, resolve, reject } = Promise.withResolvers<RoomMoveListRequests.Answer>();
        let attempts = 0;
        let cancelAttempt = (): void => {};
        const attemptNow = (): void => {
            cancelAttempt();
            cancelAttempt = this.timers.schedule(attemptNow, FIRST_ATTEMPT_AGAIN_MS * 2 ** attempts);
            attempts += 1;
            attempt(attempts);
        };
        const cancelWait = this.timers.schedule(() => resolve({ status: 'unanswered' }), ANSWER_WAIT_MS);
        const abort = (): void => reject(signal?.reason);
        signal?.addEventListener('abort', abort, { once: true });
        const answered = promise.finally(() => {
            cancelAttempt();
            cancelWait();
            signal?.removeEventListener('abort', abort);
            this.pending.delete(requestId);
        });
        this.pending.set(requestId, { change, promise: answered, settle: resolve, fail: reject, attemptNow });
        attemptNow();
        return answered;
    }
}

function toReusedRequestError(): Error {
    return new Error('The room move list request ID was already used for another change.');
}
