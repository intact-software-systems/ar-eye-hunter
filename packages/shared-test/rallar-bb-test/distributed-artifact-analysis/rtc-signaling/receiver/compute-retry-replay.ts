import { isNonnegativeNumber } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { RtcSignalingTrace } from '../compute-rtc-signaling-trace.ts';
import { difference, unique, type AnswerTiming } from '../rtc-answer-timing.ts';
import { decodeRetryReplay, type CompleteReplay } from './decode-retry-replay.ts';
import type { EndpointGenerations } from './endpoint-generations.ts';
import {
    boundaryOffsetMs,
    computeRetryHoldMs,
    isBoundaryMode,
    isRetryReplayTarget,
    RETIREMENT_MS,
    retryUsesFreshOffer,
    type RetryReplayHold,
    type RetryReplayReport
} from './retry-replay-report.ts';

export interface RetryReplayAnalysis {
    readonly mode: RetryReplayReport['mode'];
    readonly journals: number;
    readonly unselected: number;
    readonly invalidJournals: number;
    readonly partial: number;
    readonly unmatched: number;
    readonly verified: number;
    readonly samples: readonly NonNullable<ReturnType<typeof measure>>[];
}

export function computeRetryReplay(
    trace: RtcSignalingTrace,
    journals: ReadonlyMap<string, string>,
    mode: RetryReplayReport['mode']
): RetryReplayAnalysis {
    const samples: NonNullable<ReturnType<typeof measure>>[] = [];
    const counts = { journals: journals.size, unselected: 0, invalidJournals: 0, partial: 0, unmatched: 0 };
    for (const [agent, journal] of journals) {
        const report = decodeRetryReplay(journal, mode);
        if (typeof report === 'string') {
            counts[report]++;
            continue;
        }
        const sample = measure(trace, agent, report);
        if (sample) {
            samples.push(sample);
        }
        else {
            counts.unmatched++;
        }
    }
    return { mode, ...counts, verified: samples.filter((sample) => sample.verified).length, samples };
}

function measured(hold: RetryReplayHold, stage: 'offer' | 'answer', report: RetryReplayReport): boolean {
    const { startedAtEpochMs, releasedAtEpochMs, heldMs, requestedMs } = hold;
    const expected = computeRetryHoldMs({
        mode: report.mode,
        stage,
        firstAnswerGeneration: report.firstAnswerGeneration,
        startedAtEpochMs
    });
    return requestedMs === expected && releasedAtEpochMs >= startedAtEpochMs &&
        Math.abs(releasedAtEpochMs - startedAtEpochMs - heldMs) <= 10 &&
        (expected === 0 ? heldMs === 0 : heldMs >= expected - 2 && heldMs <= expected + 1000);
}

interface AnswererMatch {
    readonly report: CompleteReplay;
    readonly initial: AnswerTiming;
    readonly timing: AnswerTiming;
    readonly retry: EndpointGenerations;
}

function matchesAnswerer({ report, initial, timing, retry }: AnswererMatch): boolean {
    const { mode, retryOfferHold, retryAnswerHold } = report;
    const retirement = initial.answerer?.retiringAtEpochMs;
    const start = timing.answerer?.startedAtEpochMs;
    if (start == null) {
        return false;
    }
    const retryRetirement = timing.answerer?.retiringAtEpochMs;
    const activeAtRelease = retryRetirement == null || retryRetirement > retryAnswerHold.releasedAtEpochMs;
    if (retryUsesFreshOffer(mode)) {
        if (retry.answerGenerationChange !== 'different' || retirement == null || start <= retirement) {
            return false;
        }
        // The answerer can renew automatically while the offerer still holds its retry.
        return mode === 'fresh' || (retryOfferHold.releasedAtEpochMs > retirement && activeAtRelease);
    }
    if (
        initial.answerer?.startedAtEpochMs !== start || retryRetirement !== retirement ||
        !retry.reuseSelected || retry.answerGenerationChange !== 'same'
    ) {
        return false;
    }
    if (mode === 'near') {
        return retirement != null && retirement >= timing.submittedAtEpochMs &&
            retirement - timing.submittedAtEpochMs <= 5000;
    }
    // A renewed watchdog can outlive either release. Do not select late trials on failure.
    return mode === 'before'
        ? activeAtRelease
        : activeAtRelease || (retirement != null && retirement > timing.submittedAtEpochMs &&
            retirement < retryAnswerHold.releasedAtEpochMs);
}

function measure(trace: RtcSignalingTrace, agent: string, report: CompleteReplay) {
    const {
        firstOfferGeneration,
        firstAnswerGeneration,
        retryOfferGeneration,
        retryAnswerGeneration,
        retryOfferHold,
        retryAnswerHold,
        suppressedAtEpochMs
    } = report;
    function find(offer: number, answer: number) {
        return unique(trace.endpointGenerations.filter((row) =>
            row.offerGeneration === offer &&
            row.answerGeneration === answer && trace.negotiations[row.negotiationIndex].offerer === agent
        ));
    }
    const first = find(firstOfferGeneration, firstAnswerGeneration);
    const retry = find(retryOfferGeneration, retryAnswerGeneration);
    if (!first || !retry || retry.previousNegotiationIndex !== first.negotiationIndex) {
        return;
    }
    const original = trace.negotiations[first.negotiationIndex];
    const next = trace.negotiations[retry.negotiationIndex];
    const initial = original.answerTiming;
    const timing = next.answerTiming;
    if (!original.answerer || original.answerer !== next.answerer || !initial || !timing) {
        return;
    }
    const retirement = initial.answerer?.retiringAtEpochMs;
    const start = initial.answerer?.startedAtEpochMs;
    const deadline = start == null ? null : start + RETIREMENT_MS;
    const release = retryAnswerHold.releasedAtEpochMs;
    const releaseMinusDeadlineMs = difference(release, deadline);
    const remainingAtSubmissionMs = retirement == null ? null : retirement - timing.submittedAtEpochMs;
    const exposure = measured(retryOfferHold, 'offer', report) && measured(retryAnswerHold, 'answer', report) &&
        isRetryReplayTarget(firstOfferGeneration, firstAnswerGeneration, suppressedAtEpochMs) &&
        retryOfferGeneration > firstOfferGeneration && initial.receivedAtEpochMs === null &&
        initial.submittedAtEpochMs <= suppressedAtEpochMs && suppressedAtEpochMs <= retryOfferHold.startedAtEpochMs &&
        retryOfferHold.releasedAtEpochMs <= timing.submittedAtEpochMs &&
        timing.submittedAtEpochMs <= retryAnswerHold.startedAtEpochMs &&
        (timing.receivedAtEpochMs === null || timing.receivedAtEpochMs >= retryAnswerHold.releasedAtEpochMs) &&
        (retry.appliedAtEpochMs === null || retry.appliedAtEpochMs >= retryAnswerHold.releasedAtEpochMs) &&
        retryAnswerHold.requestedMs > 0 && (!retryUsesFreshOffer(report.mode) || retryOfferHold.requestedMs > 0);
    const verified = exposure && matchesAnswerer({ report, initial, timing, retry }) &&
        (!isBoundaryMode(report.mode) ||
            (releaseMinusDeadlineMs !== null &&
                Math.abs(releaseMinusDeadlineMs - boundaryOffsetMs(report.mode)) <= 100));
    const replacement = trace.endpointGenerations.find((row) =>
        row.negotiationIndex === retry.replacementNegotiationIndex
    );
    return {
        firstNegotiationIndex: first.negotiationIndex,
        retryNegotiationIndex: retry.negotiationIndex,
        verified,
        exposure,
        retryOfferHold,
        retryAnswerHold,
        remainingAtSubmissionMs,
        releaseMinusDeadlineMs,
        releaseMinusOriginalRetirementMs: difference(release, retirement),
        applicationMinusDeadlineMs: difference(retry.appliedAtEpochMs, deadline),
        applicationMinusOriginalRetirementMs: difference(retry.appliedAtEpochMs, retirement),
        answerGenerationChange: retry.answerGenerationChange,
        reuseSelected: retry.reuseSelected,
        applicationMinusAnswererRetirementMs: timing.applicationMinusAnswererRetirementMs,
        establishment: retry.establishment,
        replacementNegotiationIndex: retry.replacementNegotiationIndex,
        replacementEstablishment: replacement?.establishment ?? null,
        ...measureRecovery(trace, retry)
    };
}

interface Recovery {
    readonly laterEstablishmentNegotiationIndex: number | null;
    readonly recovery: 'same-offer-generation' | 'newer-offer-generation' | null;
    readonly retryApplicationToBothMs: number | null;
}

// The predecessor links are scoped to the original directed sessions. Never reconnect a
// broken chain by agent name, even when the same two agents establish later.
function measureRecovery(trace: RtcSignalingTrace, retry: EndpointGenerations): Recovery {
    const absent = { laterEstablishmentNegotiationIndex: null, recovery: null, retryApplicationToBothMs: null };
    const seen = new Set<number>();
    let current = retry;
    while (current.establishment !== 'both') {
        const next = unique(
            trace.endpointGenerations.filter((row) => row.previousNegotiationIndex === current.negotiationIndex)
        );
        if (!next || seen.has(next.negotiationIndex)) {
            return absent;
        }
        seen.add(next.negotiationIndex);
        current = next;
    }
    if (
        current === retry || retry.offerGeneration === null || current.offerGeneration === null ||
        current.offerGeneration < retry.offerGeneration
    ) {
        return absent;
    }
    const timing = trace.negotiations[current.negotiationIndex].answerTiming;
    const local = timing?.offerer?.establishedAtEpochMs;
    const remote = timing?.answerer?.establishedAtEpochMs;
    const applied = retry.appliedAtEpochMs;
    const elapsed = local != null && remote != null && applied !== null ? Math.max(local, remote) - applied : null;
    return {
        laterEstablishmentNegotiationIndex: current.negotiationIndex,
        recovery: current.offerGeneration === retry.offerGeneration
            ? 'same-offer-generation'
            : 'newer-offer-generation',
        retryApplicationToBothMs: isNonnegativeNumber(elapsed) ? elapsed : null
    };
}
