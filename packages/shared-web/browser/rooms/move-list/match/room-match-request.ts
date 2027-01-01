import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { isDefinitiveApiMutationFailure } from '../../../api/is-definitive-api-mutation-failure.ts';
import type { RallarRoomMoveList } from '../rallar-room-move-list.ts';
import type { RoomMatchChange } from './resolve-room-match-change.ts';

const ANSWER_WAIT_MS = 10_000;

export namespace RoomMatchRequest {
    export interface Dependencies {
        readonly list: Pick<RallarRoomMoveList, 'open' | 'append' | 'report'>;
        readonly timers: Timers;
        /** The list refused the change that it still needs; a late answer about an earlier change is not told. */
        readonly onRefused: (code: RoomMoveListChange.Refusal) => void;
        /** No answer came, so the change goes out again. */
        readonly onUnanswered: () => void;
    }
}

/** Sends the list the change it still needs, one attempt at a time and ever less often, until the list takes it. */
export class RoomMatchRequest {
    private readonly dependencies: RoomMatchRequest.Dependencies;
    private readonly retries = new FailureBackoff({ baseMs: 1_000, maxMs: 30_000 });
    private readonly stopped = new AbortController();
    private due: RoomMatchChange | null = null;
    /** A change keeps its request ID until it is answered or has failed for good, so it counts once. */
    private unanswered: { readonly change: RoomMatchChange; readonly requestId: string; } | null = null;
    private isInFlight = false;
    private cancelRetry = (): void => {};

    constructor(dependencies: RoomMatchRequest.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Null once the list needs nothing. Another change than before goes out at once, or after the attempt under way. */
    setDue(due: RoomMatchChange | null): void {
        if (jsonEquals(due, this.due)) {
            return;
        }
        this.due = due;
        this.retries.recordSuccess();
        this.cancelRetry();
        if (!this.isInFlight) {
            void this.attempt();
        }
    }

    stop(): void {
        this.setDue(null);
        this.stopped.abort();
    }

    private async attempt(): Promise<void> {
        const change = this.due;
        if (change === null) {
            return;
        }
        this.isInFlight = true;
        const isTaken = await this.send(change);
        this.isInFlight = false;
        if (!jsonEquals(change, this.due)) {
            void this.attempt();
        }
        else if (!isTaken) {
            const { timers } = this.dependencies;
            const nowMs = timers.nowMs();
            this.cancelRetry = timers.schedule(() => this.attempt(), this.retries.recordFailure(nowMs) - nowMs);
        }
    }

    private async send(change: RoomMatchChange): Promise<boolean> {
        if (this.unanswered === null || !jsonEquals(this.unanswered.change, change)) {
            this.unanswered = { change, requestId: crypto.randomUUID() };
        }
        const answer = await this.readAnswer(change, this.unanswered.requestId);
        if (answer !== null) {
            this.unanswered = null;
        }
        if (!jsonEquals(change, this.due)) {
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
        change: RoomMatchChange,
        requestId: string
    ): Promise<RoomMoveListChange.Outcome | null> {
        const { list } = this.dependencies;
        const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(ANSWER_WAIT_MS)]);
        try {
            const answer = change.action === 'open'
                ? await list.open({ ...change, requestId, signal })
                : change.action === 'append'
                ? await list.append({ ...change, requestId, signal })
                : await list.report({ ...change, requestId, signal });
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
