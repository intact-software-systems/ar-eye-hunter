import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { SessionRouteHandover } from './session-route-handover.ts';
import { encodeSessionRouteNotice, type SessionRouteClaim, type SessionRouteNotice } from './session-route-notice.ts';
import type { SessionRouteView } from './session-route-view.ts';

/**
 * An unanswered claim is repeated after 1 s, then 2, 4, 8 and every 16 s: a lost notice costs a second, and a dead
 * process's many sessions cost eleven notices each, not 120, until its lease lapses.
 */
const CLAIM_REPEAT_BACKOFF: FailureBackoff.Config = { baseMs: 1_000, maxMs: 16_000 };

export namespace SessionRouteNoticeWay {
    export interface Dependencies {
        readonly transport: SessionRouteHandover.NoticeTransport;
        readonly channel: string;
        readonly view: SessionRouteView;
        /** The clock the view reads. */
        readonly nowMs: () => number;
        readonly onFailure: (error: Error) => void;
        /** Told once a notice is published after `failedCount` were not. */
        readonly onPublishedAgain: (failedCount: number) => void;
    }
}

interface ClaimRepeats {
    readonly generationVersion: number;
    readonly backoff: FailureBackoff;
}

/**
 * One of the ways the notices take between the processes. Each is complete by itself: it carries every claim, repeats
 * it until it is answered, and brings back the answer to what it carried. So neither waits for the other, and what both
 * bring changes nothing the second time.
 */
export class SessionRouteNoticeWay {
    readonly #dependencies: SessionRouteNoticeWay.Dependencies;
    readonly #claimRepeats = new Map<string, ClaimRepeats>();
    /** The notices that failed since the last that was published. */
    #failedCount = 0;

    constructor(dependencies: SessionRouteNoticeWay.Dependencies) {
        this.#dependencies = dependencies;
    }

    async subscribe(onNotice: (notice: SessionRouteNotice) => void): Promise<void> {
        await this.#dependencies.transport.subscribe(this.#dependencies.channel, onNotice);
    }

    /** One that is not published is repeated as an unanswered one is. */
    publishClaim(claim: SessionRouteClaim): void {
        this.#scheduleRepeat(claim);
        void this.publish(claim);
    }

    /** Never rejects: a claim is repeated, and a release is sent again for the repeated claim. */
    async publish(notice: SessionRouteNotice): Promise<void> {
        const { transport, channel, onFailure, onPublishedAgain } = this.#dependencies;
        const encoded = encodeSessionRouteNotice(notice, channel);
        if (encoded.right === undefined) {
            onFailure(new Error(`${notice.kind} notice is too large to publish: ${encoded.left?.bytes} bytes`));
            return;
        }
        try {
            await transport.publish(encoded.right);
        }
        catch (error) {
            this.#failedCount += 1;
            // Only the first of an outage: until it ends each notice fails, and each claim is repeated.
            if (this.#failedCount === 1) {
                onFailure(new Error(`${notice.kind} notice was not published`, { cause: toError(error) }));
            }
            return;
        }
        if (this.#failedCount > 0) {
            onPublishedAgain(this.#failedCount);
            this.#failedCount = 0;
        }
    }

    /** One notice at a time, so that many unanswered claims never take more than one database connection. */
    async repeatUnansweredClaims(stopping: AbortSignal): Promise<void> {
        const { view } = this.#dependencies;
        const unanswered = view.getUnansweredClaims();
        this.#forgetAnsweredClaims(unanswered);
        for (const { sessionId } of unanswered) {
            if (stopping.aborted) {
                return;
            }
            // Read again at its turn: an earlier publish may have taken long, and this claim's socket closed meanwhile.
            const claim = view.getUnansweredClaim(sessionId);
            if (claim !== undefined && this.#isRepeatDue(claim)) {
                await this.publish(claim);
                this.#scheduleRepeat(claim);
            }
        }
    }

    #forgetAnsweredClaims(unanswered: readonly SessionRouteClaim[]): void {
        const sessionIds = new Set(unanswered.map((claim) => claim.sessionId));
        for (const sessionId of this.#claimRepeats.keys()) {
            if (!sessionIds.has(sessionId)) {
                this.#claimRepeats.delete(sessionId);
            }
        }
    }

    #isRepeatDue(claim: SessionRouteClaim): boolean {
        return this.#getRepeats(claim)?.backoff.getRetryAtMs(this.#dependencies.nowMs()) === undefined;
    }

    #scheduleRepeat(claim: SessionRouteClaim): void {
        const repeats = this.#getRepeats(claim) ?? {
            generationVersion: claim.generationVersion,
            backoff: new FailureBackoff(CLAIM_REPEAT_BACKOFF)
        };
        repeats.backoff.recordFailure(this.#dependencies.nowMs());
        this.#claimRepeats.set(claim.sessionId, repeats);
    }

    #getRepeats(claim: SessionRouteClaim): ClaimRepeats | undefined {
        const repeats = this.#claimRepeats.get(claim.sessionId);
        return repeats?.generationVersion === claim.generationVersion ? repeats : undefined;
    }
}
