import type { Negotiation, RtcSignalingTrace } from '../compute-rtc-signaling-trace.ts';
import { unique, type AnswerTiming } from '../rtc-answer-timing.ts';
import type { AnswerReceiver } from './rtc-answer-receivers.ts';

interface Exchange {
    readonly receiver: AnswerReceiver;
    readonly timing: AnswerTiming;
    readonly reuseSelected: boolean;
}

export interface EndpointGenerations {
    readonly negotiationIndex: number;
    readonly offerGeneration: number | null;
    readonly answerGeneration: number;
    readonly previousNegotiationIndex: number | null;
    readonly answerGenerationChange: 'same' | 'different' | null;
    readonly reuseSelected: boolean;
    readonly remainingAtSubmissionMs: number | null;
    readonly appliedAtEpochMs: number | null;
    readonly replacementNegotiationIndex: number | null;
    readonly establishment: 'both' | 'replaced' | 'retired-before-application' | 'ambiguous' | 'unconfirmed';
}

// Generation numbers belong to directed session pairs. Agent names can span several sessions.
// Cross-endpoint ordering requires clocks on the same time base.
export function traceEndpointGenerations(
    sessions: readonly Negotiation[],
    negotiations: RtcSignalingTrace['negotiations'],
    receivers: readonly AnswerReceiver[]
): EndpointGenerations[] {
    const pairs = new Map<string, Exchange[]>();
    for (const receiver of receivers) {
        const { negotiationIndex } = receiver;
        const { offerer, answerer } = sessions[negotiationIndex];
        const { offer, answerTiming } = negotiations[negotiationIndex];
        if (!answerTiming) {
            continue;
        }
        const key = JSON.stringify([offerer, answerer]);
        const pair = pairs.get(key) ?? [];
        const routes = offer.decisions.filter((decision) => decision.stage === 'reuse-selected');
        pair.push({ receiver, timing: answerTiming, reuseSelected: unique(routes) !== null });
        pairs.set(key, pair);
    }
    const result: EndpointGenerations[] = [];
    for (const pair of pairs.values()) {
        pair.sort((a, b) => a.timing.submittedAtEpochMs - b.timing.submittedAtEpochMs);
        for (const [index, exchange] of pair.entries()) {
            const { timing, receiver, reuseSelected } = exchange;
            const { negotiationIndex, offerGeneration, answerGeneration } = receiver;
            const tied = pair[index - 1]?.timing.submittedAtEpochMs === timing.submittedAtEpochMs ||
                pair[index + 1]?.timing.submittedAtEpochMs === timing.submittedAtEpochMs;
            const previous =
                tied || pair[index - 2]?.timing.submittedAtEpochMs === pair[index - 1]?.timing.submittedAtEpochMs
                    ? undefined
                    : pair[index - 1];
            const retirement = timing.answerer?.retiringAtEpochMs;
            result.push({
                negotiationIndex,
                offerGeneration,
                answerGeneration,
                reuseSelected,
                previousNegotiationIndex: previous?.receiver.negotiationIndex ?? null,
                answerGenerationChange: previous
                    ? previous.timing.generation === answerGeneration ? 'same' : 'different'
                    : null,
                remainingAtSubmissionMs: retirement == null ? null : retirement - timing.submittedAtEpochMs,
                appliedAtEpochMs: timing.offerer?.descriptionAtEpochMs ?? null,
                ...attributeEstablishment(exchange, pair)
            });
        }
    }
    return result.sort((a, b) => a.negotiationIndex - b.negotiationIndex);
}

function attributeEstablishment(
    exchange: Exchange,
    pair: readonly Exchange[]
): Pick<EndpointGenerations, 'establishment' | 'replacementNegotiationIndex'> {
    const { receiver, timing } = exchange;
    const { offerer, answerer } = timing;
    const replacementNegotiationIndex = null;
    if (receiver.offerGeneration === null) {
        return { establishment: 'ambiguous', replacementNegotiationIndex };
    }
    if (!offerer) {
        return { establishment: 'unconfirmed', replacementNegotiationIndex };
    }
    const applied = offerer.descriptionAtEpochMs;
    const established = offerer.establishedAtEpochMs;
    // A receiver can apply several answers on the same native attempt. Do not credit
    // its eventual establishment to an earlier application that was superseded.
    const competing = pair.flatMap((other) => {
        const at = other.timing.offerer?.descriptionAtEpochMs;
        return other !== exchange && other.receiver.offerGeneration === receiver.offerGeneration &&
                at !== undefined && at >= applied && (established === null || at <= established)
            ? [{ at, other }]
            : [];
    }).sort((a, b) => a.at - b.at);
    const first = competing[0];
    if (first) {
        const { at, other } = first;
        if (
            at === applied || at === established || at === competing[1]?.at ||
            other.timing.generation === timing.generation
        ) {
            return { establishment: 'ambiguous', replacementNegotiationIndex };
        }
        return { establishment: 'replaced', replacementNegotiationIndex: other.receiver.negotiationIndex };
    }
    if (answerer?.retiringAtEpochMs != null && answerer.retiringAtEpochMs < applied) {
        return { establishment: 'retired-before-application', replacementNegotiationIndex };
    }
    const remote = answerer?.establishedAtEpochMs;
    // Reusing the answering setup for another offer before it connected also
    // prevents assigning that setup's success to the earlier receiver.
    if (
        remote != null && pair.some(({ timing: other }) =>
            other !== timing && other.generation === timing.generation &&
            other.submittedAtEpochMs >= timing.submittedAtEpochMs && other.submittedAtEpochMs <= remote
        )
    ) {
        return { establishment: 'ambiguous', replacementNegotiationIndex };
    }
    const both = established !== null && remote != null && established >= applied && remote >= applied &&
        (answerer?.retiringAtEpochMs == null || answerer.retiringAtEpochMs > Math.max(remote, established)) &&
        (offerer.retiringAtEpochMs === null || offerer.retiringAtEpochMs > Math.max(remote, established));
    return { establishment: both ? 'both' : 'unconfirmed', replacementNegotiationIndex };
}
