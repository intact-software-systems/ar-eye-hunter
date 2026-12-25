import {
    EDGE_TRIAL_ACK_TIMEOUT_MS,
    EDGE_TRIAL_MAX_RESENDS,
    type EdgeTrialHop,
    type EdgeTrialPageRecord,
    type EdgeTrialRoomView
} from '../edge-trial-contract.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { isSameLink, type EdgeTrialLink } from './narrow-send-path.ts';
import type { ClosedLinkRecord } from './run-closed-link.ts';

/** A link that dies in silence fills the queue of the page that still sends into it, which is the fault and not the load. */
export const CONGESTION_REFUSAL = /congested/;
/** A frame sent just before the link closed may still arrive. */
const IN_FLIGHT_MS = 500;
const REPEATS_AFTER_MS = Array.from(
    { length: EDGE_TRIAL_MAX_RESENDS },
    (_, index) => (index + 1) * EDGE_TRIAL_ACK_TIMEOUT_MS
);

export interface ClosedLinkMessageFigures {
    readonly messages: number;
    readonly pairs: number;
    readonly missed: number;
    /** Pairs that got the message more than 500 ms after it was sent. */
    readonly late: number;
    /** Every repeat was used up, or the deadline passed, without all confirmations. */
    readonly toldFailed: number;
    /** Of those, the messages that every recipient had. */
    readonly falselyFailed: number;
}

export interface ProbeFigures {
    readonly sent: number;
    readonly lost: number;
    readonly lostBeforeClosing: number;
    /** From the closing of the link; undefined when nothing was lost after it. */
    readonly firstLostAfterMs: number | undefined;
    readonly lastLostAfterMs: number | undefined;
    /** From the first position of a row of lost ones to the next one that arrived, or to the last one sent. */
    readonly longestOutageMs: number;
    /** Lost ones of which the copies sent at each time a reliable send is repeated, 2, 4 and 6 s later, were lost too. */
    readonly lostWithEveryRepeat: number;
}

/** Times count from the closing of the link, and those in pairs are of its two ends. */
export interface ClosedLinkFigures {
    readonly pathPairs: number;
    readonly deadEndPairs: number;
    /** The trial's own frames and ACKs. The link counts as closed only when none came. */
    readonly framesReceivedOverClosedLink: number;
    readonly framesSentIntoClosedLink: number;
    /** Over the whole run, as a page notes no time for a refusal: sends that an end refused because a queue was full. */
    readonly congestedSendsAtEnds: number;
    /** When an end first stopped to count the link as one it can send over. */
    readonly noticedAfterMs: readonly (number | undefined)[];
    /** How long an end counted the closed link as open until it was released, all spells together. */
    readonly takenForOpenMs: readonly number[];
    /** When both ends counted the link as open again after its release. */
    readonly usableAgainAfterMs: number | undefined;
    /** When both ends held a layout that does not name the link. */
    readonly leftLayoutAfterMs: number | undefined;
    /** Newer layouts that the link's first end took until the link was released. */
    readonly layoutChanges: number;
    readonly deadLinkReportsAfterMs: readonly number[];
    readonly probe: ProbeFigures;
    readonly whileClosed: ClosedLinkMessageFigures;
    readonly otherwise: ClosedLinkMessageFigures;
}

export function computeClosedLinkFigures(run: EdgeTrialRun): ClosedLinkFigures | undefined {
    const { closedLink, participants } = run;
    if (closedLink === undefined) {
        return undefined;
    }
    const { effect: { link, pathPairs, deadEndPairs }, closedAtMs, releasedAtMs } = closedLink;
    const ends = link.map((sessionId) => findParticipant(participants, sessionId));
    const isWhileClosed = (atMs: number) => atMs >= closedAtMs && atMs < releasedAtMs;
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    return {
        pathPairs: pathPairs.length,
        deadEndPairs: deadEndPairs.length,
        framesReceivedOverClosedLink: countFramesOverClosedLink(run),
        framesSentIntoClosedLink: toCrossings(participants, closedLink, 'sent').length,
        congestedSendsAtEnds: ends.flatMap(({ refusals }) => Object.entries(refusals))
            .reduce((total, [reason, count]) => total + (CONGESTION_REFUSAL.test(reason) ? count : 0), 0),
        ...computeEndViews(ends, closedLink),
        deadLinkReportsAfterMs: participants.flatMap(({ linkObservation }) =>
            linkObservation?.deadLinkReportsAtMs ?? []
        )
            .map((atMs) => atMs - closedAtMs)
            .toSorted((left, right) => left - right),
        probe: computeProbeFigures(participants, closedLink),
        whileClosed: computeMessageFigures(outcomes.filter(({ sentAtMs }) => isWhileClosed(sentAtMs))),
        otherwise: computeMessageFigures(outcomes.filter(({ sentAtMs }) => !isWhileClosed(sentAtMs)))
    };
}

function findParticipant(
    participants: readonly EdgeTrialParticipant[],
    sessionId: string
): EdgeTrialPageRecord {
    return participants.find((participant) => participant.sessionId === sessionId)!;
}

/** The frames that still arrived over the link while it was held closed; 0 for a run that closed none. */
export function countFramesOverClosedLink({ closedLink, participants }: EdgeTrialRun): number {
    return closedLink === undefined
        ? 0
        : toCrossings(participants, closedLink, 'received')
            .filter(({ atMs }) => atMs > closedLink.closedAtMs + IN_FLIGHT_MS).length;
}

function toCrossings(
    participants: readonly EdgeTrialParticipant[],
    { effect: { link }, closedAtMs, releasedAtMs }: ClosedLinkRecord,
    crossedDirection: EdgeTrialHop['direction']
): readonly EdgeTrialHop[] {
    return participants.flatMap(({ linkObservation }) => linkObservation?.hops ?? [])
        .filter(({ fromSessionId, toSessionId, atMs, direction }) =>
            direction === crossedDirection && isSameLink([fromSessionId, toSessionId], link) &&
            atMs >= closedAtMs && atMs < releasedAtMs
        );
}

function computeEndViews(
    ends: readonly EdgeTrialPageRecord[],
    { effect: { link }, closedAtMs, releasedAtMs }: ClosedLinkRecord
): Pick<
    ClosedLinkFigures,
    'noticedAfterMs' | 'takenForOpenMs' | 'usableAgainAfterMs' | 'leftLayoutAfterMs' | 'layoutChanges'
> {
    const endViews = ends.map(({ linkObservation }, index) => ({
        otherEnd: link[1 - index]!,
        views: linkObservation!.roomViews
    }));
    const toAfterMs = (atMs: number | undefined) => atMs === undefined ? undefined : atMs - closedAtMs;
    return {
        noticedAfterMs: endViews.map(({ otherEnd, views }) =>
            toAfterMs(
                views.find(({ atMs, readyPeerIds }) => atMs >= closedAtMs && !readyPeerIds.includes(otherEnd))?.atMs
            )
        ),
        takenForOpenMs: endViews.map(({ otherEnd, views }) =>
            computeReadyMs(views, otherEnd, { fromMs: closedAtMs, toMs: releasedAtMs })
        ),
        usableAgainAfterMs: toAfterMs(
            resolveLatest(
                endViews.map(({ otherEnd, views }) =>
                    views.find(({ atMs, readyPeerIds }) => atMs >= releasedAtMs && readyPeerIds.includes(otherEnd))
                        ?.atMs
                )
            )
        ),
        leftLayoutAfterMs: toAfterMs(
            resolveLatest(
                endViews.map(({ views }) =>
                    views.find((view) =>
                        view.atMs >= closedAtMs && view.layoutVersion !== undefined && !namesLink(view, link)
                    )?.atMs
                )
            )
        ),
        layoutChanges: countLayoutChanges(endViews[0]!.views, { fromMs: closedAtMs, toMs: releasedAtMs })
    };
}

function namesLink({ nextHopsBySessionId }: EdgeTrialRoomView, [left, right]: EdgeTrialLink): boolean {
    return nextHopsBySessionId[left]?.includes(right) ?? false;
}

/** Undefined unless every end has a time. */
function resolveLatest(timesMs: readonly (number | undefined)[]): number | undefined {
    const known = timesMs.filter((atMs) => atMs !== undefined);
    return known.length < timesMs.length ? undefined : Math.max(...known);
}

interface TimeSpan {
    readonly fromMs: number;
    readonly toMs: number;
}

function computeReadyMs(views: readonly EdgeTrialRoomView[], peerId: string, { fromMs, toMs }: TimeSpan): number {
    return views.reduce((readyMs, { atMs, readyPeerIds }, index) => {
        const untilMs = Math.min(views[index + 1]?.atMs ?? Infinity, toMs);
        return readyMs + (readyPeerIds.includes(peerId) ? Math.max(0, untilMs - Math.max(atMs, fromMs)) : 0);
    }, 0);
}

function countLayoutChanges(views: readonly EdgeTrialRoomView[], { fromMs, toMs }: TimeSpan): number {
    const versions = (isCounted: (atMs: number) => boolean) =>
        new Set(views.filter(({ atMs }) => isCounted(atMs)).flatMap(({ layoutVersion }) => layoutVersion ?? []));
    return versions((atMs) => atMs >= fromMs && atMs < toMs).difference(versions((atMs) => atMs < fromMs)).size;
}

function computeProbeFigures(
    participants: readonly EdgeTrialParticipant[],
    { probePair, closedAtMs }: ClosedLinkRecord
): ProbeFigures {
    const probeSends = findParticipant(participants, probePair.from).linkObservation!.probeSends
        .filter(({ toSessionId }) => toSessionId === probePair.to);
    const { probeReceipts } = findParticipant(participants, probePair.to).linkObservation!;
    // An earlier probe of another page numbered its positions alike, and those arrived before these were sent.
    const sentAtMsByNumber = new Map(probeSends.map(({ number, atMs }) => [number, atMs]));
    const arrivedNumbers = new Set(
        probeReceipts.filter(({ number, atMs }) => atMs >= (sentAtMsByNumber.get(number) ?? Infinity))
            .map(({ number }) => number)
    );
    const lost = probeSends.filter(({ number }) => !arrivedNumbers.has(number));
    const lostSinceClosing = lost.filter(({ atMs }) => atMs >= closedAtMs);
    let outageFromMs: number | undefined;
    let longestOutageMs = 0;
    for (const { number, atMs } of probeSends) {
        const isLost = !arrivedNumbers.has(number);
        outageFromMs ??= isLost ? atMs : undefined;
        longestOutageMs = Math.max(longestOutageMs, atMs - (outageFromMs ?? atMs));
        outageFromMs = isLost ? outageFromMs : undefined;
    }
    return {
        sent: probeSends.length,
        lost: lost.length,
        lostBeforeClosing: lost.length - lostSinceClosing.length,
        firstLostAfterMs: lostSinceClosing.length === 0 ? undefined : lostSinceClosing[0]!.atMs - closedAtMs,
        lastLostAfterMs: lostSinceClosing.length === 0 ? undefined : lostSinceClosing.at(-1)!.atMs - closedAtMs,
        longestOutageMs,
        lostWithEveryRepeat: lost.filter(({ atMs }) =>
            REPEATS_AFTER_MS.every((afterMs) => {
                const repeat = probeSends.find((send) => send.atMs >= atMs + afterMs);
                return repeat !== undefined && !arrivedNumbers.has(repeat.number);
            })
        ).length
    };
}

function computeMessageFigures(outcomes: readonly EdgeTrialMessageOutcome[]): ClosedLinkMessageFigures {
    const sum = (toCount: (outcome: EdgeTrialMessageOutcome) => number) =>
        outcomes.reduce((total, outcome) => total + toCount(outcome), 0);
    return {
        messages: outcomes.length,
        pairs: sum(({ pairs }) => pairs),
        missed: sum(({ missed }) => missed),
        late: sum(({ lateArrivalsMs }) => lateArrivalsMs.length),
        toldFailed: sum(({ state }) => Number(state === 'failed' || state === 'expired')),
        falselyFailed: sum(({ falseFailure }) => Number(falseFailure !== undefined))
    };
}
