import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialMessageOutcome } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { hasFoundNoWay } from './compute-refused-first-copies.ts';

/** Every time is since the message's send. */
export interface HeldFirstCopy {
    readonly key: string;
    readonly pairs: number;
    readonly arrived: number;
    /**
     * Until the page first had a layout to send it over and tried a copy, or until the message's end. The copy may then
     * have waited on for its link.
     */
    readonly heldForMs: number;
    /** Undefined when no copy ever got on a data channel. */
    readonly firstCopyAfterMs: number | undefined;
    /**
     * When, before its first copy left, the page first had an accepted layout and an open link to a next hop in it who
     * had not left. Undefined when it never had while the message was open, and in a run that did not observe its links.
     */
    readonly wayAfterMs: number | undefined;
}

export interface HeldFirstCopyFigures {
    /** Of senders who stayed. */
    readonly messages: number;
    readonly pairs: number;
    readonly arrived: number;
    readonly neverLeft: number;
    /** Of those, the ones that had a way. */
    readonly neverLeftDespiteAWay: number;
    readonly held: readonly HeldFirstCopy[];
}

/**
 * The messages that the product held for want of a way: it says so of the message before it tries any copy. Edge delivery
 * holds none in its carrier. It offers a refused first copy again every 250 ms, which is the same to the message.
 */
export function computeHeldFirstCopyFigures(
    { participants }: EdgeTrialRun,
    outcomes: readonly EdgeTrialMessageOutcome[]
): HeldFirstCopyFigures {
    const participantBySession = new Map(participants.map((participant) => [participant.sessionId, participant]));
    const held = outcomes.flatMap((outcome): readonly HeldFirstCopy[] => {
        const sender = participantBySession.get(outcome.senderId)!;
        const send = sender.sends.find(({ key }) => key === outcome.key)!;
        const firstCopy = sender.framesSent.find(({ keys }) => keys.includes(send.key));
        const heldUntilMs = hasFoundNoWay(sender, send)
            ? findFirstTakenCopyAtMs(sender, send) ?? send.endedAtMs
            : resolveHeldUntilMs(sender, send);
        if (heldUntilMs === undefined) {
            return [];
        }
        const wayAtMs = findWayAtMs(sender, participantBySession, {
            fromMs: send.atMs,
            untilMs: firstCopy?.atMs ?? send.endedAtMs ?? Infinity
        });
        return [{
            key: send.key,
            pairs: outcome.pairs,
            arrived: outcome.pairOutcomes.filter(({ arrival }) => arrival !== undefined).length,
            heldForMs: heldUntilMs - send.atMs,
            firstCopyAfterMs: firstCopy && firstCopy.atMs - send.atMs,
            wayAfterMs: wayAtMs === undefined ? undefined : wayAtMs - send.atMs
        }];
    });
    const neverLeft = held.filter(({ firstCopyAfterMs }) => firstCopyAfterMs === undefined);
    return {
        messages: held.length,
        pairs: held.reduce((sum, { pairs }) => sum + pairs, 0),
        arrived: held.reduce((sum, { arrived }) => sum + arrived, 0),
        neverLeft: neverLeft.length,
        neverLeftDespiteAWay: neverLeft.filter(({ wayAfterMs }) => wayAfterMs !== undefined).length,
        held
    };
}

/** The first later copy of edge delivery that its carrier took. It numbers them from the first, which is no resend. */
function findFirstTakenCopyAtMs(
    { resends, edgeDelivery }: EdgeTrialParticipant,
    { key, msgId }: EdgeTrialSendRecord
): number | undefined {
    const refused = new Set(
        edgeDelivery?.refusedCopies.filter((copy) => copy.msgId === msgId).map(({ number }) => number)
    );
    return resends.filter((resend) => resend.key === key).find((_, index) => !refused.has(index + 2))?.atMs;
}

function resolveHeldUntilMs(
    { settlements }: EdgeTrialParticipant,
    { msgId, endedAtMs }: EdgeTrialSendRecord
): number | undefined {
    const ofTries = settlements.filter((settlement) =>
        settlement.msgId === msgId && (settlement.kind === 'attempt-started' || settlement.kind === 'attempt-settled')
    );
    return ofTries[0]?.outcome === 'not-ready'
        ? ofTries.find(({ kind }) => kind === 'attempt-started')?.atMs ?? endedAtMs
        : undefined;
}

function findWayAtMs(
    { sessionId, linkObservation }: EdgeTrialParticipant,
    participantBySession: ReadonlyMap<string, EdgeTrialParticipant>,
    { fromMs, untilMs }: { readonly fromMs: number; readonly untilMs: number; }
): number | undefined {
    const roomViews = linkObservation?.roomViews ?? [];
    for (const [index, { atMs, nextHopsBySessionId, readyPeerIds }] of roomViews.entries()) {
        const sinceMs = Math.max(atMs, fromMs);
        const isInTime = sinceMs <= untilMs && (roomViews[index + 1]?.atMs ?? Infinity) > sinceMs;
        const hasWay = (nextHopsBySessionId[sessionId] ?? []).some((peerId) =>
            readyPeerIds.includes(peerId) && (participantBySession.get(peerId)?.leftAtMs ?? Infinity) > sinceMs
        );
        if (isInTime && hasWay) {
            return sinceMs;
        }
    }
    return undefined;
}
