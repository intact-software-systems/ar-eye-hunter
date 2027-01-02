import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { isDefinitiveApiMutationFailure } from '../../../api/is-definitive-api-mutation-failure.ts';
import type { RallarRoomMoveList } from '../rallar-room-move-list.ts';
import type { RoomMoveListPlace } from '../room-move-list-place.ts';
import { DueAttempts } from './due-attempts.ts';

const ANSWER_WAIT_MS = 10_000;

export namespace RoomMatchRequest {
    export type List = Pick<RallarRoomMoveList, RoomMoveListChange['action']>;

    export interface Dependencies {
        readonly list: RoomMatchRequest.List;
        readonly timers: Timers;
        /** The list refused the change that it still needs; a late answer about an earlier change is not told. */
        readonly onRefused: (code: RoomMoveListChange.Refusal) => void;
        /** No answer came, so the change goes out again. */
        readonly onUnanswered: () => void;
    }
}

/** Sends the list the change it still needs until the list takes it. */
export class RoomMatchRequest {
    private readonly dependencies: RoomMatchRequest.Dependencies;
    private readonly attempts: DueAttempts<RoomMoveListChange>;
    private readonly stopped = new AbortController();
    /**
     * A change keeps its request ID until it is answered or has failed for good, so it counts once. An opening also loses
     * it once it is no longer due: the list opens once anyway, and a later wish needs its own answer.
     */
    private unanswered: { readonly change: RoomMoveListChange; readonly requestId: string; } | null = null;

    constructor(dependencies: RoomMatchRequest.Dependencies) {
        this.dependencies = dependencies;
        this.attempts = new DueAttempts(dependencies.timers, (change) => this.send(change));
    }

    /** Null once the list needs nothing. */
    setDue(change: RoomMoveListChange | null): void {
        if (this.unanswered?.change.action === 'open' && !jsonEquals(this.unanswered.change, change)) {
            this.unanswered = null;
        }
        this.attempts.setDue(change);
    }

    /** The next change is another one than those before, also when it says the same, so it gets its own request ID. */
    forgetEarlier(): void {
        this.unanswered = null;
    }

    stop(): void {
        this.setDue(null);
        this.stopped.abort();
    }

    private async send(change: RoomMoveListChange): Promise<boolean> {
        if (this.unanswered === null || !jsonEquals(this.unanswered.change, change)) {
            this.unanswered = { change, requestId: crypto.randomUUID() };
        }
        const sent = this.unanswered;
        const answer = await this.readAnswer(change, sent.requestId);
        if (answer !== null) {
            if (this.unanswered !== sent) {
                return false;
            }
            this.unanswered = null;
        }
        if (!this.attempts.isDue(change)) {
            return false;
        }
        if (answer === null) {
            this.dependencies.onUnanswered();
        }
        else if (answer.status === 'refused') {
            this.dependencies.onRefused(answer.code);
        }
        return answer !== null && answer.status !== 'refused';
    }

    /** Null when no answer came in time. */
    private async readAnswer(
        change: RoomMoveListChange,
        requestId: string
    ): Promise<RoomMoveListChange.Outcome | null> {
        const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(ANSWER_WAIT_MS)]);
        try {
            const answer = await writeRoomMatchChange(this.dependencies.list, change, { requestId, signal });
            return answer.status === 'unanswered' ? null : answer;
        }
        catch (error) {
            if (isDefinitiveApiMutationFailure(toError(error))) {
                this.unanswered = null;
            }
            if (!this.stopped.signal.aborted) {
                console.warn('A room match could not change its list yet', error);
            }
            return null;
        }
    }
}

function writeRoomMatchChange(
    list: RoomMatchRequest.List,
    change: RoomMoveListChange,
    options: { readonly requestId: string; readonly signal: AbortSignal; }
): Promise<RoomMoveListChange.Outcome | RoomMoveListPlace.Unanswered> {
    switch (change.action) {
        case 'open':
            return list.open({ ...change, ...options });
        case 'append':
            return list.append({ ...change, ...options });
        case 'deal':
            return list.deal({ ...change, ...options });
        case 'pass':
            return list.pass({ ...change, ...options });
        case 'report':
            return list.report({ ...change, ...options });
    }
}
