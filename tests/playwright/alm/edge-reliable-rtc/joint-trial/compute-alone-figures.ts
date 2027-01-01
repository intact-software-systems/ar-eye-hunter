import { EDGE_TRIAL_TTL_MS, type EdgeTrialArm, type EdgeTrialWebSocketDirection } from '../edge-trial-contract.ts';
import { toPageLoads, type PageLoad } from '../run/compute-busiest-page.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeHeldFirstCopyFigures, type HeldFirstCopyFigures } from './compute-held-first-copies.ts';
import { computeReachableSessionIds, toLinkSpans } from './compute-link-chains.ts';
import { toPageLoadsWithoutSetting } from './compute-receipt-setting-bytes.ts';
import {
    computeRefusedFirstCopyFigures,
    computeRefusedFirstCopyKeys,
    type RefusedFirstCopyFigures
} from './compute-refused-first-copies.ts';
import { computeRowFigures, type RowFigures, type RowsNote } from './compute-row-figures.ts';

/** Shares of counted pairs, by the time from the send to the first arrival. */
export interface ReachFigures {
    readonly pairs: number;
    readonly within1s: number;
    readonly within3s: number;
    readonly within8s: number;
    readonly within18s: number;
    /** Within the 30 s that a message lives. */
    readonly byTheEnd: number;
}

/**
 * Copies of room messages, counted whole: each is 0 when the server had no part. The hand-overs are no proof of that,
 * since today's way notes one for a message that RTC could not take, also where no server follows.
 */
export interface ServerPartFigures {
    readonly copiesToServer: number;
    readonly copiesFromServer: number;
    readonly arrivalsFromServer: number;
}

/** What the rooms without the server's help are judged by, beside the figures that every room has. */
export interface AloneFigures {
    readonly arm: EdgeTrialArm;
    readonly condition: string;
    readonly seed: number;
    readonly reach: {
        readonly ofAll: ReachFigures;
        /** Of the pairs that had a way. This and `withoutWay` are undefined when the run did not observe its links. */
        readonly withAWay: ReachFigures | undefined;
        /** Without the messages of `refusedFirstCopies` and `heldFirstCopies`, and undefined where the first cannot be told. */
        readonly firstCopyTaken: ReachFigures | undefined;
        readonly withAWayAndFirstCopyTaken: ReachFigures | undefined;
    };
    readonly withoutWay:
        | {
            /** No chain of open links led from the sender to the player while the message lived, and it never arrived. */
            readonly pairs: number;
            /** No chain is in the records though the message arrived: what they miss. These count as having had a way. */
            readonly arrivedAllTheSame: number;
        }
        | undefined;
    readonly refusedFirstCopies: RefusedFirstCopyFigures | undefined;
    /** Of the ways with the step; the others hold none for want of a way. */
    readonly heldFirstCopies: HeldFirstCopyFigures;
    /**
     * Sends that the product refused since too many before them had failed. The two ends and Edge state each copy here,
     * the other ways each message. It voids nothing in these rooms.
     */
    readonly circuitOpenRefusals: number;
    /** Data and confirmations that all pages sent, for each player that got a message, counted pair or not. */
    readonly rtcBytesPerDelivery: number;
    /** Calculated: the same copies without the bytes of the trial's receipt setting, which Edge does not send. */
    readonly rtcBytesPerDeliveryWithoutSetting: number;
    /** Undefined in a run that did not count its WebSocket. */
    readonly server: ServerPartFigures | undefined;
    readonly rows: RowFigures | undefined;
}

interface CountedPair {
    readonly delayMs: number;
    /** Undefined when the run did not observe its links. */
    readonly hadWay: boolean | undefined;
    readonly hasArrivedWithoutChain: boolean;
    /** Undefined when the run cannot tell it. */
    readonly wasFirstCopyTaken: boolean | undefined;
}

export function computeAloneFigures(run: EdgeTrialRun, rowsNotes: readonly RowsNote[] | undefined): AloneFigures {
    const { input: { arm, condition, seed }, participants } = run;
    const messages = participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0).length;
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    const refusedKeys = computeRefusedFirstCopyKeys(run);
    const heldFirstCopies = computeHeldFirstCopyFigures(run, outcomes);
    const notTakenKeys = refusedKeys?.union(new Set(heldFirstCopies.held.map(({ key }) => key)));
    const pairs = toCountedPairs(run, outcomes, notTakenKeys);
    const isObserved = participants.every(({ linkObservation }) => linkObservation !== undefined);
    const isRefusalKnown = refusedKeys !== undefined;
    const ofTaken = pairs.filter(({ wasFirstCopyTaken }) => wasFirstCopyTaken);
    const toReachWithAWay = (ofPairs: readonly CountedPair[]) => toReachFigures(ofPairs.filter(({ hadWay }) => hadWay));
    return {
        arm,
        condition,
        seed,
        reach: {
            ofAll: toReachFigures(pairs),
            withAWay: isObserved ? toReachWithAWay(pairs) : undefined,
            firstCopyTaken: isRefusalKnown ? toReachFigures(ofTaken) : undefined,
            withAWayAndFirstCopyTaken: isObserved && isRefusalKnown ? toReachWithAWay(ofTaken) : undefined
        },
        withoutWay: isObserved
            ? {
                pairs: pairs.filter(({ hadWay }) => !hadWay).length,
                arrivedAllTheSame: pairs.filter(({ hasArrivedWithoutChain }) => hasArrivedWithoutChain).length
            }
            : undefined,
        refusedFirstCopies: refusedKeys && computeRefusedFirstCopyFigures(run, outcomes, refusedKeys),
        heldFirstCopies,
        circuitOpenRefusals: countCircuitOpenRefusals(participants),
        rtcBytesPerDelivery: computeRtcBytesPerDelivery(run, toPageLoads(participants)),
        rtcBytesPerDeliveryWithoutSetting: computeRtcBytesPerDelivery(run, toPageLoadsWithoutSetting(run)),
        server: computeServerPart(run),
        rows: rowsNotes && computeRowFigures(rowsNotes, run, messages)
    };
}

function toCountedPairs(
    { participants }: EdgeTrialRun,
    outcomes: readonly EdgeTrialMessageOutcome[],
    notTakenKeys: ReadonlySet<string> | undefined
): readonly CountedPair[] {
    const spans = toLinkSpans(participants);
    return outcomes.flatMap(({ key, senderId, sentAtMs, pairOutcomes }) => {
        const reachable = spans &&
            computeReachableSessionIds(spans, { senderId, sentAtMs, endsAtMs: sentAtMs + EDGE_TRIAL_TTL_MS });
        return pairOutcomes.map(({ recipientId, arrival }) => ({
            delayMs: arrival?.afterMs ?? Infinity,
            hadWay: reachable && (arrival !== undefined || reachable.has(recipientId)),
            hasArrivedWithoutChain: arrival !== undefined && reachable?.has(recipientId) === false,
            wasFirstCopyTaken: notTakenKeys && !notTakenKeys.has(key)
        }));
    });
}

function toReachFigures(pairs: readonly CountedPair[]): ReachFigures {
    const toShareWithin = (limitMs: number) => pairs.filter(({ delayMs }) => delayMs <= limitMs).length / pairs.length;
    return {
        pairs: pairs.length,
        within1s: toShareWithin(1_000),
        within3s: toShareWithin(3_000),
        within8s: toShareWithin(8_000),
        within18s: toShareWithin(18_000),
        byTheEnd: toShareWithin(EDGE_TRIAL_TTL_MS)
    };
}

/** Edge delivery's first copies are among the refusals, and its later ones are noted apart. */
function countCircuitOpenRefusals(participants: EdgeTrialRun['participants']): number {
    const isCircuitOpen = (reason: string) => reason.includes('circuit-open');
    const ofLaterCopies = participants.flatMap(({ edgeDelivery }) => edgeDelivery?.refusedCopies ?? [])
        .filter(({ number, reason }) => number > 1 && isCircuitOpen(reason)).length;
    return participants.flatMap(({ refusals }) => Object.entries(refusals))
        .reduce((sum, [reason, count]) => sum + (isCircuitOpen(reason) ? count : 0), ofLaterCopies);
}

function computeRtcBytesPerDelivery({ participants }: EdgeTrialRun, loads: readonly PageLoad[]): number {
    const bytes = loads.reduce((sum, { dataBytes, ackBytes }) => sum + dataBytes + ackBytes, 0);
    const deliveries = participants.reduce(
        (sum, { receipts }) => sum + new Set(receipts.map(({ key }) => key)).size,
        0
    );
    return bytes / deliveries;
}

function computeServerPart({ participants }: EdgeTrialRun): ServerPartFigures | undefined {
    if (participants.every(({ webSocket }) => webSocket === undefined)) {
        return undefined;
    }
    const countCopies = (directions: readonly EdgeTrialWebSocketDirection[]) =>
        directions.reduce((sum, { data }) => sum + data.frames, 0);
    const webSockets = participants.flatMap(({ webSocket }) => webSocket ?? []);
    return {
        copiesToServer: countCopies(webSockets.map(({ sent }) => sent)),
        copiesFromServer: countCopies(webSockets.map(({ received }) => received)),
        arrivalsFromServer: participants.flatMap(({ receipts }) => receipts).filter(({ way }) => way === 'ws').length
    };
}
