import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { CONGESTION_REFUSAL } from '../closed-link/compute-closed-link-figures.ts';
import type { EdgeTrialArm, EdgeTrialResendRecord } from '../edge-trial-contract.ts';
import { computeSenderHistories } from '../resend-wait/compute-message-histories.ts';
import { computeBusiestPage, toPageLoads } from '../run/compute-busiest-page.ts';
import { computeEdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';
import { computeEdgeTrialMessageOutcomes } from '../run/compute-edge-trial-message-outcomes.ts';
import { computeLateShare, computeVoidReasons } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeHandOverFigures, type HandOverFigures } from './compute-hand-over-figures.ts';
import { computeRowFigures, type RowFigures, type RowsNote } from './compute-row-figures.ts';
import { computeTruthCases, type TruthCase, type TruthCaseKind } from './compute-truth-cases.ts';

const LATE_MS = 3_000;
const MOST_LATE_PAIRS = 1_000;

export interface TruthFigures {
    readonly pairs: number;
    /** Pairs. The three below count messages. */
    readonly missed: number;
    /** Each time a page's application got a message again. */
    readonly givenTwice: number;
    readonly wronglyAcknowledged: number;
    readonly undeliveredThoughAllHadItAndStayed: number;
    readonly undeliveredThoughAllHadItOneLeft: number;
    readonly acknowledgedThoughALeaverLacksIt: number;
}

export interface ResendFigures {
    /** A receipt wait ran out. */
    readonly afterWait: number;
    /** RTC had refused the copy before, so it is no resend by the count of either design. */
    readonly afterRefusal: number;
}

/** What the page of the joint trial needs of one run, alike for each of its ways. A missed pair is one that came never. */
export interface JointTrialFigures {
    readonly arm: EdgeTrialArm;
    readonly condition: string;
    readonly pages: number;
    readonly seed: number;
    readonly voidReasons: readonly string[];
    readonly hostBusyShare: number;
    readonly messages: number;
    readonly states: Readonly<Record<string, number>>;
    readonly truth: TruthFigures;
    /** The same for the pairs with the slowed page itself, which count nowhere else; undefined when no page was slowed. */
    readonly ofSlowedPage: TruthFigures & { readonly name: string; readonly shareOfPairs: number; } | undefined;
    /** Players who stayed and never got a message of somebody who left. */
    readonly lostToALeaver: number;
    readonly shareLaterThan: Readonly<Record<'3s' | '5s' | '8s' | '15s', number>>;
    readonly medianMs: number | 'never' | undefined;
    readonly p99Ms: number | 'never' | undefined;
    readonly pairsLaterThan3s: number;
    readonly isCollapsed: boolean;
    readonly medianMsToAcknowledged: number | undefined;
    readonly resends: ResendFigures;
    readonly handOvers: HandOverFigures;
    /** Copies of data that the server sent on; undefined for a run recorded before the trial counted them. */
    readonly serverCopiesPerMessage: number | undefined;
    /** Undefined when the rows were not counted. */
    readonly rows: RowFigures | undefined;
    readonly busiestPage: {
        readonly name: string;
        readonly bytesPerMessage: number;
        /** Of that page, and of whichever page used the most. */
        readonly processorShare: number;
        readonly largestProcessorShare: number;
    };
    /**
     * What the carrier did not take in the end. The two ends state each frame they send here, today's arms each message, so
     * these compare a way with itself alone.
     */
    readonly refusals: Readonly<Record<string, number>>;
    /** Each answer of the product that a channel is full, to a copy of any type and in every way alike. */
    readonly fullChannelAnswers: number | undefined;
    readonly failedJoins: number;
}

export interface JointTrialRunFigures {
    readonly figures: JointTrialFigures;
    readonly cases: readonly TruthCase[];
}

export function computeJointTrialFigures(
    run: EdgeTrialRun,
    rowsNotes: readonly RowsNote[] | undefined
): JointTrialRunFigures {
    const { input: { arm, condition, pageCount, seed }, participants } = run;
    const { messages, states, webSocket, refusals, cpuShareMax } = computeEdgeTrialFigures(run);
    const busiest = computeBusiestPage(toPageLoads(participants), messages);
    const cases = computeTruthCases(run);
    const delays = computePairDelays(run);
    const pairsLaterThan3s = delays.counted.filter((delayMs) => delayMs > LATE_MS).length;
    const hasNotedFullChannels = participants.every(({ fullChannels }) => fullChannels !== undefined);
    return {
        cases,
        figures: {
            arm,
            condition,
            pages: pageCount,
            seed,
            // The two ends record each frame a full channel refused, today's arms only a message that failed for it.
            voidReasons: computeVoidReasons(run).filter((reason) => !CONGESTION_REFUSAL.test(reason)),
            hostBusyShare: run.hostBusyShare,
            messages,
            states,
            truth: toTruthFigures(delays.counted, cases.filter(({ isOfSlowedPage }) => !isOfSlowedPage)),
            ofSlowedPage: run.slowPage && {
                name: run.slowPage.name,
                shareOfPairs: run.slowPage.shareOfPairs,
                ...toTruthFigures(delays.ofSlowedPage, cases.filter(({ isOfSlowedPage }) => isOfSlowedPage))
            },
            lostToALeaver: countLostToALeaver(run),
            shareLaterThan: {
                '3s': computeLateShare(delays.counted, LATE_MS),
                '5s': computeLateShare(delays.counted, 5_000),
                '8s': computeLateShare(delays.counted, 8_000),
                '15s': computeLateShare(delays.counted, 15_000)
            },
            medianMs: toRankedDelay(delays.counted, 0.5),
            p99Ms: toRankedDelay(delays.counted, 0.99),
            pairsLaterThan3s,
            isCollapsed: pairsLaterThan3s > MOST_LATE_PAIRS,
            medianMsToAcknowledged: computeNearestRank(
                participants.flatMap(({ sends }) => sends)
                    .filter(({ audience, state }) => audience.length > 0 && state === 'acknowledged')
                    .map(({ atMs, endedAtMs }) => endedAtMs! - atMs),
                0.5
            ),
            resends: computeResendFigures(run),
            handOvers: computeHandOverFigures(run),
            serverCopiesPerMessage: webSocket?.received.dataFramesPerMessage,
            rows: rowsNotes && computeRowFigures(rowsNotes, run, messages),
            busiestPage: {
                name: busiest.name,
                bytesPerMessage: busiest.bytesPerMessage,
                processorShare: busiest.processorShare,
                largestProcessorShare: cpuShareMax
            },
            refusals,
            fullChannelAnswers: hasNotedFullChannels
                ? participants.reduce((sum, { fullChannels }) => sum + fullChannels.length, 0)
                : undefined,
            failedJoins: run.failedJoins.length
        }
    };
}

/** Of every counted pair, from the send to the first arrival; infinite for one that was missed. */
function computePairDelays(
    run: EdgeTrialRun
): { readonly counted: readonly number[]; readonly ofSlowedPage: readonly number[]; } {
    const slowedId = run.participants.find(({ name }) => name === run.slowPage?.name)?.sessionId;
    const pairs = computeEdgeTrialMessageOutcomes(run).flatMap(({ senderId, pairOutcomes }) =>
        pairOutcomes.map(({ recipientId, arrival }) => ({
            isOfSlowedPage: slowedId !== undefined && (senderId === slowedId || recipientId === slowedId),
            delayMs: arrival?.afterMs ?? Infinity
        }))
    );
    const { counted = [], ofSlowedPage = [] } = Object.groupBy(
        pairs,
        ({ isOfSlowedPage }) => isOfSlowedPage ? 'ofSlowedPage' : 'counted'
    );
    const toDelays = (all: typeof pairs) => all.map(({ delayMs }) => delayMs);
    return { counted: toDelays(counted), ofSlowedPage: toDelays(ofSlowedPage) };
}

function toTruthFigures(pairDelaysMs: readonly number[], cases: readonly TruthCase[]): TruthFigures {
    const toCasesOf = (kind: TruthCaseKind) => cases.filter((each) => each.kind === kind);
    return {
        pairs: pairDelaysMs.length,
        missed: pairDelaysMs.filter((delayMs) => delayMs === Infinity).length,
        givenTwice: toCasesOf('given-twice').flatMap(({ players }) => players)
            .reduce((sum, { got }) => sum + got.length - 1, 0),
        wronglyAcknowledged: toCasesOf('wrongly-acknowledged').length,
        undeliveredThoughAllHadItAndStayed: toCasesOf('undelivered-though-all-had-it-and-stayed').length,
        undeliveredThoughAllHadItOneLeft: toCasesOf('undelivered-though-all-had-it-one-left').length,
        acknowledgedThoughALeaverLacksIt: toCasesOf('acknowledged-though-a-leaver-lacks-it').length
    };
}

function countLostToALeaver({ participants, input: { pairStayMs } }: EdgeTrialRun): number {
    const isGoneBy = ({ leftAtMs }: EdgeTrialParticipant, atMs: number) => leftAtMs !== undefined && leftAtMs <= atMs;
    return participants.flatMap((sender) =>
        sender.sends.filter(({ atMs }) => isGoneBy(sender, atMs + pairStayMs)).flatMap(({ key, atMs, audience }) =>
            participants.filter((player) =>
                audience.includes(player.sessionId) && !isGoneBy(player, atMs + pairStayMs) &&
                !player.receipts.some((receipt) => receipt.key === key)
            )
        )
    ).length;
}

/** The ledger of the two ends notes its own resends; those of today's arms are read from what the carrier states. */
function computeResendFigures(run: EdgeTrialRun): ResendFigures {
    const byLedger = run.participants.flatMap(({ resends }) => [...Map.groupBy(resends, ({ key }) => key).values()]);
    // A copy that was refused goes again until one is sent, and the ledger counts them all as one resend.
    const toWaited = (resends: readonly EdgeTrialResendRecord[]) => Math.min(resends.length, run.input.maxResends);
    const byCarrier = computeSenderHistories(run).flatMap(({ messages }) => messages);
    return {
        afterWait: byLedger.reduce((sum, resends) => sum + toWaited(resends), 0) +
            byCarrier.reduce((sum, { resends }) => sum + resends.length, 0),
        afterRefusal: byLedger.reduce((sum, resends) => sum + resends.length - toWaited(resends), 0) +
            byCarrier.reduce((sum, { repairedAfterMs }) => sum + repairedAfterMs.length, 0)
    };
}

/** JSON has no infinity. */
function toRankedDelay(delaysMs: readonly number[], rank: number): number | 'never' | undefined {
    const delayMs = computeNearestRank(delaysMs, rank);
    return delayMs === Infinity ? 'never' : delayMs;
}
