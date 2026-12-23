import { Either } from '@shared/resilience/Either.ts';

import type {
    PublicationWorkloadArrival,
    PublicationWorkloadSend
} from '../compute-publication-workload-churn-figures.ts';

/** One publisher's window and what each stable subscriber of its room logged. */
export interface PublicationWorkloadPublisherWindow {
    readonly publisherAgentId: string;
    /** Every frame its loop submitted, each once. */
    readonly sends: readonly PublicationWorkloadSend[];
    /** What its stage handed to a carrier. */
    readonly admittedFrames: number;
    /** The admitted frames its carrier's loss dropped for good: over `ws` what its fault counted, else 0. */
    readonly droppedFrames: number;
    /**
     * Which of the admitted frames, by their place among them, the point's seed drops for good: their sequence numbers
     * where every frame was admitted.
     */
    readonly seededDropSequenceNumbers: readonly number[];
    readonly subscribers: readonly PublicationWorkloadSubscriberLog[];
}

export interface PublicationWorkloadSubscriberLog {
    readonly agentId: string;
    readonly arrivals: readonly PublicationWorkloadArrival[];
}

/** What one publisher's admitted frames came to at one subscriber. */
export interface PublicationWorkloadDelivery {
    readonly publisherAgentId: string;
    readonly subscriberAgentId: string;
    readonly admittedFrames: number;
    /** Submitted and not admitted: owed to no one, so no loss. */
    readonly notAdmittedFrames: number;
    readonly droppedFrames: number;
    /** The distinct frames of the publisher on the subscriber's log. */
    readonly arrivedFrames: number;
    /** The frames the subscriber was owed and did not get. Exact even where not every one of them can be named. */
    readonly missingFrames: number;
    /** The missing frames that can be named. */
    readonly missing: readonly PublicationWorkloadSend[];
    /**
     * The missing frames that cannot: a stage counts what it admits and names none of it, so of the frames that reached no
     * subscriber some were never owed, and these are among them.
     */
    readonly unnamedMissingFrames: number;
    readonly unnamedMissingAmong: readonly number[];
}

/**
 * Every admitted frame is owed to every subscriber, but for those a `ws` loss dropped. The left is evidence that
 * contradicts itself: a frame no loop submitted, more frames at the subscribers together than were owed, or more dropped
 * than the seed drops.
 */
export function computePublicationWorkloadDeliveries(
    window: PublicationWorkloadPublisherWindow
): Either<readonly string[], readonly PublicationWorkloadDelivery[]> {
    const arrived = window.subscribers.map(({ agentId, arrivals }) => ({
        agentId,
        seqs: new Set(arrivals.map(({ seq }) => seq))
    }));
    const reached = new Set(arrived.flatMap(({ seqs }) => [...seqs]));
    const issues = validateArrived(window, arrived, reached);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const neverOwed = resolveNeverOwed(window, reached);
    return Either.ofRight(arrived.map((log) => toDelivery(window, log, { reached, neverOwed })));
}

interface ArrivedFrames {
    readonly agentId: string;
    readonly seqs: ReadonlySet<number>;
}

function validateArrived(
    window: PublicationWorkloadPublisherWindow,
    arrived: readonly ArrivedFrames[],
    reached: ReadonlySet<number>
): readonly string[] {
    const submitted = window.sends.map(({ seq }) => seq);
    const { publisherAgentId, admittedFrames, droppedFrames, seededDropSequenceNumbers } = window;
    const owedCount = admittedFrames - droppedFrames;
    return [
        ...arrived.flatMap(({ agentId, seqs }) => {
            const unsubmitted = [...seqs].filter((seq) => !submitted.includes(seq));
            return unsubmitted.length === 0
                ? []
                : [`${agentId} logged frames ${publisherAgentId} never submitted: ${unsubmitted.join(', ')}`];
        }),
        ...(reached.size > owedCount
            ? [
                `the subscribers logged ${reached.size} frames of ${publisherAgentId}, more frames than the ` +
                `${owedCount} owed to them`
            ]
            : []),
        ...(droppedFrames > seededDropSequenceNumbers.length
            ? [
                `the fault of ${publisherAgentId} dropped ${droppedFrames} frames, and the seed drops ` +
                `${seededDropSequenceNumbers.length} of the ${admittedFrames} admitted`
            ]
            : [])
    ];
}

/** Which frames of the window reached any subscriber, and which are known to be owed to none. */
interface OwedFrames {
    readonly reached: ReadonlySet<number>;
    readonly neverOwed: ReadonlySet<number> | undefined;
}

function toDelivery(
    window: PublicationWorkloadPublisherWindow,
    { agentId, seqs }: ArrivedFrames,
    { reached, neverOwed }: OwedFrames
): PublicationWorkloadDelivery {
    const missing = window.sends.filter(({ seq }) =>
        !seqs.has(seq) && (neverOwed === undefined ? reached.has(seq) : !neverOwed.has(seq))
    );
    const missingFrames = Math.max(missing.length, window.admittedFrames - window.droppedFrames - seqs.size);
    return {
        publisherAgentId: window.publisherAgentId,
        subscriberAgentId: agentId,
        admittedFrames: window.admittedFrames,
        notAdmittedFrames: window.sends.length - window.admittedFrames,
        droppedFrames: window.droppedFrames,
        arrivedFrames: seqs.size,
        missingFrames,
        missing,
        unnamedMissingFrames: missingFrames - missing.length,
        unnamedMissingAmong: missingFrames === missing.length ? [] : toUnreached(window, reached)
    };
}

/**
 * The submitted frames owed to no one, where the record can name them: the seed's own where every frame was admitted,
 * or those that reached no subscriber where they are exactly as many. `undefined` where it cannot.
 */
function resolveNeverOwed(
    window: PublicationWorkloadPublisherWindow,
    reached: ReadonlySet<number>
): ReadonlySet<number> | undefined {
    const neverOwedCount = window.sends.length - window.admittedFrames + window.droppedFrames;
    if (window.admittedFrames === window.sends.length && window.seededDropSequenceNumbers.length === neverOwedCount) {
        return new Set(window.seededDropSequenceNumbers);
    }
    const unreached = toUnreached(window, reached);
    return unreached.length === neverOwedCount ? new Set(unreached) : undefined;
}

function toUnreached(window: PublicationWorkloadPublisherWindow, reached: ReadonlySet<number>): readonly number[] {
    return window.sends.map(({ seq }) => seq).filter((seq) => !reached.has(seq));
}
