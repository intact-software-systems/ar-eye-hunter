import type { JsonComparisonObject } from '../../../../json-compare/compare-json-values.ts';
import { isIdentityList } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import type { FleetEvidence, FleetIndex } from '../compute-participants.ts';
import { computeDurationSummary, type DurationSummary } from './compute-duration-summary.ts';
import {
    computeReceiverHistories,
    decodeReady,
    decodeTimedEvent,
    matchesConnection,
    precedes,
    type ReceiverHistory
} from './compute-receiver-histories.ts';

export interface FleetTiming {
    readonly connectionMs: DurationSummary;
    readonly layoutMs: DurationSummary;
    readonly deliveryMs: DurationSummary;
}

export interface RecordedDelivery {
    readonly row: JsonComparisonObject;
    readonly count: number;
}

export function computeFleetTiming(
    evidence: FleetEvidence,
    index: FleetIndex,
    received: ReadonlyMap<string, RecordedDelivery>
): FleetTiming {
    const ids = [...evidence.roster.github, ...evidence.roster.cloudflare];
    const histories = computeReceiverHistories(evidence, index, ids);
    const connectionMs: number[] = [];
    const layoutMs: number[] = [];
    const deliveryMs: number[] = [];
    const readyRounds = new Set<string>();
    for (const history of histories.values()) {
        const barriers = history.barriers.sort((a, b) => a.runtime.eventOrdinal - b.runtime.eventOrdinal);
        if (
            !isIdentityList(barriers.map((sample) => sample.runtime.eventId)) || !matchesConnection(barriers, evidence)
        ) {
            continue;
        }
        connectionMs.push(barriers[1].at - barriers[0].at);
        const ready = decodeReady(history, ids);
        if (!ready) {
            continue;
        }
        readyRounds.add(ready.barrierId);
        layoutMs.push(ready.at - barriers[2].at);
        const delivery = computeDeliveryTime(history, index, received);
        if (delivery !== undefined) {
            deliveryMs.push(delivery);
        }
    }
    const agreed = readyRounds.size === 1;
    return {
        connectionMs: computeDurationSummary(connectionMs),
        layoutMs: computeDurationSummary(agreed ? layoutMs : []),
        deliveryMs: computeDurationSummary(agreed ? deliveryMs : [])
    };
}

// Peers may receive their verdict before this browser. Controls already queued at local release cost no further wait.
function computeDeliveryTime(
    history: ReceiverHistory,
    index: FleetIndex,
    received: ReadonlyMap<string, RecordedDelivery>
): number | undefined {
    const { agent, barriers } = history;
    if (!agent?.targets.length) {
        return undefined;
    }
    const ready = barriers[barriers.length - 1];
    const lastArrival = barriers[barriers.length - 2];
    const events = new Set(barriers.map((sample) => sample.runtime.eventId));
    const ordinals = new Set<number>();
    let last = ready.at;
    for (const session of agent.targets) {
        const sender = index.bySession.get(session);
        const receipt = sender && received.get(sender.id + '>' + agent.id);
        const sample = receipt?.count === 1 && decodeTimedEvent(receipt.row, history);
        if (
            !sample || events.has(sample.runtime.eventId) || ordinals.has(sample.runtime.eventOrdinal) ||
            !precedes(lastArrival, sample) || !(precedes(ready, sample) || precedes(sample, ready))
        ) {
            return undefined;
        }
        events.add(sample.runtime.eventId);
        ordinals.add(sample.runtime.eventOrdinal);
        last = Math.max(last, sample.at);
    }
    return last - ready.at;
}
