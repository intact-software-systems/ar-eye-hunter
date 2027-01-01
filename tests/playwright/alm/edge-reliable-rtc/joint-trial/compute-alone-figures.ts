import { EDGE_TRIAL_TTL_MS, type EdgeTrialArm, type EdgeTrialWebSocketDirection } from '../edge-trial-contract.ts';
import { toPageLoads } from '../run/compute-busiest-page.ts';
import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeReachableSessionIds, toLinkSpans } from './compute-link-chains.ts';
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

export interface RefusedFirstCopyFigures {
    /** RTC did not take their first copy, which then went again after `--refused-retry`. */
    readonly messages: number;
    readonly pairs: number;
    /** Arrived before the message went again after a wait, which T, O, M and M2 would have had to sit out. */
    readonly beforeFirstWaitEnded: number;
    /** Of those, by a copy that went again: a neighbour may have taken the first copy that another refused. */
    readonly broughtByRetry: number;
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
    readonly reach: ReachFigures;
    /** Of the pairs that had a way. This and `withoutWay` are undefined when the run did not observe its links. */
    readonly reachWithAWay: ReachFigures | undefined;
    readonly withoutWay:
        | {
            /** No chain of open links led from the sender to the player while the message lived, and it never arrived. */
            readonly pairs: number;
            /** No chain is in the records though the message arrived: what they miss. These count as having had a way. */
            readonly arrivedAllTheSame: number;
        }
        | undefined;
    /** Undefined for a way that has no such step, and for a run that did not number its resends. */
    readonly refusedFirstCopies: RefusedFirstCopyFigures | undefined;
    /** Data and confirmations that all pages sent, for each player that got a message, counted pair or not. */
    readonly rtcBytesPerDelivery: number;
    /** Undefined in a run that did not count its WebSocket. */
    readonly server: ServerPartFigures | undefined;
    readonly rows: RowFigures | undefined;
}

interface CountedPair {
    readonly key: string;
    readonly delayMs: number;
    readonly isByResend: boolean;
    /** Undefined when the run did not observe its links. */
    readonly hadChain: boolean | undefined;
}

export function computeAloneFigures(run: EdgeTrialRun, rowsNotes: readonly RowsNote[] | undefined): AloneFigures {
    const { input: { arm, condition, seed }, participants } = run;
    const messages = participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0).length;
    const pairs = toCountedPairs(run);
    const isObserved = pairs.every(({ hadChain }) => hadChain !== undefined);
    const chainless = pairs.filter(({ hadChain }) => hadChain === false);
    const withoutWay = chainless.filter(({ delayMs }) => delayMs === Infinity);
    return {
        arm,
        condition,
        seed,
        reach: toReachFigures(pairs),
        reachWithAWay: isObserved ? toReachFigures(pairs.filter((pair) => !withoutWay.includes(pair))) : undefined,
        withoutWay: isObserved
            ? { pairs: withoutWay.length, arrivedAllTheSame: chainless.length - withoutWay.length }
            : undefined,
        refusedFirstCopies: computeRefusedFirstCopyFigures(run, pairs),
        rtcBytesPerDelivery: computeRtcBytesPerDelivery(run),
        server: computeServerPart(run),
        rows: rowsNotes && computeRowFigures(rowsNotes, run, messages)
    };
}

function toCountedPairs(run: EdgeTrialRun): readonly CountedPair[] {
    const spans = toLinkSpans(run.participants);
    return computeEdgeTrialMessageOutcomes(run).flatMap(({ key, senderId, sentAtMs, pairOutcomes }) => {
        const reachable = spans &&
            computeReachableSessionIds(spans, { senderId, sentAtMs, endsAtMs: sentAtMs + EDGE_TRIAL_TTL_MS });
        return pairOutcomes.map(({ recipientId, arrival }) => ({
            key,
            delayMs: arrival?.afterMs ?? Infinity,
            isByResend: arrival?.way === 'resend',
            hadChain: reachable?.has(recipientId)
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

function computeRefusedFirstCopyFigures(
    { input: { arm }, participants }: EdgeTrialRun,
    pairs: readonly CountedPair[]
): RefusedFirstCopyFigures | undefined {
    const hasNumbered = participants.every(({ resends }) => resends.every(({ waitsOver }) => waitsOver !== undefined));
    if (arm !== 'ends-joining' || !hasNumbered) {
        return undefined;
    }
    const refused = participants.flatMap(({ sends, resends }) =>
        sends.flatMap(({ key, atMs }) => {
            const own = resends.filter((resend) => resend.key === key);
            const firstAfterWait = own.find(({ waitsOver }) => waitsOver !== 0);
            return own[0]?.waitsOver === 0 ? [[key, (firstAfterWait?.atMs ?? Infinity) - atMs] as const] : [];
        })
    );
    const firstWaitEndedMs = new Map(refused);
    const ofRefused = pairs.filter(({ key }) => firstWaitEndedMs.has(key));
    const before = ofRefused.filter(({ key, delayMs }) => delayMs < firstWaitEndedMs.get(key)!);
    return {
        messages: refused.length,
        pairs: ofRefused.length,
        beforeFirstWaitEnded: before.length,
        broughtByRetry: before.filter(({ isByResend }) => isByResend).length
    };
}

function computeRtcBytesPerDelivery({ participants }: EdgeTrialRun): number {
    const bytes = toPageLoads(participants).reduce((sum, { dataBytes, ackBytes }) => sum + dataBytes + ackBytes, 0);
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
