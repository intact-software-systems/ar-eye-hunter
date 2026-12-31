import type { EdgeTrialReceiptRecord, EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import { traceCopies, type TracedCopy } from '../resend-wait/compute-message-histories.ts';
import {
    computeEdgeTrialMessageOutcomes,
    type EdgeTrialMessageOutcome
} from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';

/**
 * The last two are counted apart from the others (D1406): everybody unconfirmed at the end had left, or the leaver may
 * have got the message after its record was read.
 */
export type TruthCaseKind =
    | 'missed'
    | 'given-twice'
    | 'wrongly-acknowledged'
    | 'undelivered-though-all-had-it-and-stayed'
    | 'undelivered-though-all-had-it-one-left'
    | 'acknowledged-though-a-leaver-lacks-it';

/** One message that speaks against a way, with all that the run recorded of it. Every time is since its send. */
export interface TruthCase {
    readonly kind: TruthCaseKind;
    /** The case is the slowed page's own, as its sender or because it alone was concerned. It does not count. */
    readonly isOfSlowedPage: boolean;
    readonly key: string;
    readonly sender: string;
    readonly sentAfterStartMs: number;
    readonly state: string;
    readonly endedAfterMs: number | undefined;
    readonly handedOver: { readonly afterMs: number; readonly reason: string; } | undefined;
    /** Who never got it, or got it twice, or of an undelivered one had not confirmed or had left. */
    readonly players: readonly TruthCasePlayer[];
    /** Each copy on a data channel, relayed ones too. The run does not record the server's copies one by one. */
    readonly copies: readonly TruthCaseCopy[];
}

export interface TruthCasePlayer {
    readonly name: string;
    /** Negative for one who was there before the send. */
    readonly joinedAfterMs: number;
    readonly leftAfterMs: number | undefined;
    readonly leftBy: string | undefined;
    readonly got: readonly { readonly afterMs: number; readonly way: EdgeTrialReceiptRecord['way']; }[];
}

export interface TruthCaseCopy {
    readonly from: string;
    readonly to: string;
    readonly afterMs: number;
    /** Undefined when it never came out at the other page. */
    readonly arrivedAfterMs: number | undefined;
}

export interface UndeliveredOnlyLeaversLack {
    readonly count: number;
    /** Of those: a player who stayed was unconfirmed too, so the sender would have been told it without the leaver. */
    readonly withAStayerUnconfirmed: number;
}

interface FoundCase {
    readonly kind: TruthCaseKind;
    readonly sender: EdgeTrialParticipant;
    readonly send: EdgeTrialSendRecord;
    readonly players: readonly EdgeTrialParticipant[];
}

interface JudgedMessage {
    readonly outcome: EdgeTrialMessageOutcome;
    readonly sender: EdgeTrialParticipant;
    readonly send: EdgeTrialSendRecord;
    readonly audience: readonly EdgeTrialParticipant[];
}

export function computeTruthCases(run: EdgeTrialRun): readonly TruthCase[] {
    const slowed = run.participants.find(({ name }) => name === run.slowPage?.name);
    const found = [...findWrongOutcomes(run), ...findRepeats(run)].flatMap((each) => splitOffSlowedPage(each, slowed));
    if (found.length === 0) {
        return [];
    }
    const toCopies = createCopyReader(run);
    return found.map(({ kind, sender, send, players, isOfSlowedPage }) => ({
        kind,
        isOfSlowedPage,
        key: send.key,
        sender: sender.name,
        sentAfterStartMs: send.atMs - run.startedAtMs,
        state: send.state,
        endedAfterMs: toAfterMs(send, send.endedAtMs),
        handedOver: send.handedOver && {
            afterMs: send.handedOver.atMs - send.atMs,
            reason: send.handedOver.reason
        },
        players: players.map((player) => toCasePlayer(player, send)),
        copies: toCopies(send)
    }));
}

function findWrongOutcomes(run: EdgeTrialRun): readonly FoundCase[] {
    return toJudgedMessages(run).flatMap((message) => [...findLosses(message), ...findWrongFailure(message)]);
}

function toJudgedMessages(run: EdgeTrialRun): readonly JudgedMessage[] {
    const participantBySession = new Map(run.participants.map((participant) => [participant.sessionId, participant]));
    return computeEdgeTrialMessageOutcomes(run).map((outcome) => {
        const sender = participantBySession.get(outcome.senderId)!;
        const send = sender.sends.find(({ key }) => key === outcome.key)!;
        const audience = send.audience.flatMap((sessionId) => participantBySession.get(sessionId) ?? []);
        return { outcome, sender, send, audience };
    });
}

function findLosses({ outcome, sender, send, audience }: JudgedMessage): readonly FoundCase[] {
    const isAcknowledged = outcome.state === 'acknowledged';
    const lostBy = new Set(
        outcome.pairOutcomes.filter(({ arrival }) => arrival === undefined).map(({ recipientId }) => recipientId)
    );
    const stayed = new Set(outcome.pairOutcomes.map(({ recipientId }) => recipientId));
    const losers = audience.filter(({ sessionId }) => lostBy.has(sessionId));
    const leavers = audience.filter(({ sessionId, receipts }) =>
        !stayed.has(sessionId) && !receipts.some(({ key }) => key === send.key)
    );
    const toCases = (kind: TruthCaseKind, players: readonly EdgeTrialParticipant[]): readonly FoundCase[] =>
        players.length === 0 ? [] : [{ kind, sender, send, players }];
    return [
        ...toCases('missed', losers),
        ...(isAcknowledged ? toCases('wrongly-acknowledged', losers) : []),
        ...(isAcknowledged ? toCases('acknowledged-though-a-leaver-lacks-it', leavers) : [])
    ];
}

function findWrongFailure({ outcome, sender, send, audience }: JudgedMessage): readonly FoundCase[] {
    if (outcome.falseFailure === undefined) {
        return [];
    }
    const unconfirmed = toUnconfirmed(sender, send);
    const hasLeft = createLeftCheck(send);
    const isApart = unconfirmed.size > 0 &&
        audience.filter(({ sessionId }) => unconfirmed.has(sessionId)).every(hasLeft);
    const kind = isApart ? 'undelivered-though-all-had-it-one-left' : 'undelivered-though-all-had-it-and-stayed';
    const players = audience.filter((player) => unconfirmed.has(player.sessionId) || hasLeft(player));
    return [{ kind, sender, send, players }];
}

/** Messages told undelivered that only players who had left by then lack, so the sender was not told wrong. */
export function countUndeliveredOnlyLeaversLack(run: EdgeTrialRun): UndeliveredOnlyLeaversLack {
    const undelivered = toJudgedMessages(run).flatMap(({ outcome: { state }, sender, send, audience }) => {
        const lacking = audience.filter(({ receipts }) => !receipts.some(({ key }) => key === send.key));
        const hasLeft = createLeftCheck(send);
        const unconfirmed = toUnconfirmed(sender, send);
        const isOnlyLeavers = (state === 'failed' || state === 'expired') && lacking.length > 0 &&
            lacking.every(hasLeft);
        return isOnlyLeavers
            ? [audience.some((player) => unconfirmed.has(player.sessionId) && !hasLeft(player))]
            : [];
    });
    return {
        count: undelivered.length,
        withAStayerUnconfirmed: undelivered.filter((isStayerUnconfirmed) => isStayerUnconfirmed).length
    };
}

function createLeftCheck(send: EdgeTrialSendRecord): (player: EdgeTrialParticipant) => boolean {
    return ({ leftAtMs }) => (leftAtMs ?? Infinity) < send.endedAtMs!;
}

/**
 * At the message's end. The ledger of the two ends names them itself; for today's arms the receipts tell who had
 * confirmed. The server states a receipt once, and while a leaver owes it that is only as the message runs out, so its last
 * word on who confirmed to it counts for every way, though the sender hears it just after the end.
 */
function toUnconfirmed(
    { settlements }: EdgeTrialParticipant,
    { msgId, serverMsgId, audience, missing, endedAtMs }: EdgeTrialSendRecord
): ReadonlySet<string> {
    const confirmed = settlements.filter((settlement) =>
        (settlement.msgId === msgId || settlement.msgId === serverMsgId) &&
        (settlement.carrier === 'ws' || settlement.atMs <= endedAtMs!)
    ).flatMap((settlement) => settlement.confirmed ?? []);
    return new Set(msgId === undefined ? missing : audience).difference(new Set(confirmed));
}

/** Of all pages, those of a leaver too. */
function findRepeats({ participants }: EdgeTrialRun): readonly FoundCase[] {
    const sendByKey = new Map(
        participants.flatMap((sender) => sender.sends.map((send) => [send.key, { sender, send }] as const))
    );
    const repeats = participants.flatMap((player) =>
        [...Map.groupBy(player.receipts, ({ key }) => key)].filter(([, receipts]) => receipts.length > 1)
            .map(([key]) => ({ key, player }))
    );
    return [...Map.groupBy(repeats, ({ key }) => key)].map(([key, all]) => ({
        kind: 'given-twice',
        ...sendByKey.get(key)!,
        players: all.map(({ player }) => player)
    }));
}

/** A case that concerns the slowed page and others is told twice, once for each. */
function splitOffSlowedPage(
    found: FoundCase,
    slowed: EdgeTrialParticipant | undefined
): readonly (FoundCase & { readonly isOfSlowedPage: boolean; })[] {
    if (slowed === undefined || found.sender === slowed) {
        return [{ ...found, isOfSlowedPage: slowed !== undefined }];
    }
    const others = found.players.filter((player) => player !== slowed);
    const isWithSlowed = others.length < found.players.length;
    const isOfOthers = others.length > 0 || !isWithSlowed;
    return [
        ...(isOfOthers ? [{ ...found, players: others, isOfSlowedPage: false }] : []),
        ...(isWithSlowed ? [{ ...found, players: [slowed], isOfSlowedPage: true }] : [])
    ];
}

function toCasePlayer(player: EdgeTrialParticipant, send: EdgeTrialSendRecord): TruthCasePlayer {
    const { name, joinedAtMs, leftAtMs, leftBy, receipts } = player;
    return {
        name,
        joinedAfterMs: joinedAtMs - send.atMs,
        leftAfterMs: toAfterMs(send, leftAtMs),
        leftBy,
        got: receipts.filter(({ key }) => key === send.key)
            .map(({ atMs, way }) => ({ afterMs: atMs - send.atMs, way }))
    };
}

/** A copy's frame is the platform's message; the two ends send each of theirs as a message of its own. */
function createCopyReader(
    { participants }: EdgeTrialRun
): (send: EdgeTrialSendRecord) => readonly TruthCaseCopy[] {
    const nameBySession = new Map(participants.map(({ sessionId, name }) => [sessionId, name]));
    const copiesByFrame = traceCopies(participants);
    const frameIdsByKey = new Map<string, Set<string>>();
    for (const { frameId, keys } of participants.flatMap(({ framesSent }) => framesSent)) {
        for (const key of keys) {
            frameIdsByKey.set(key, (frameIdsByKey.get(key) ?? new Set()).add(frameId));
        }
    }
    const toName = (sessionId: string) => nameBySession.get(sessionId) ?? sessionId;
    return (send) =>
        [...frameIdsByKey.get(send.key) ?? []].flatMap((frameId): readonly TracedCopy[] => copiesByFrame.get(frameId)!)
            .toSorted((left, right) => left.atMs - right.atMs)
            .map(({ from, to, atMs, arrivedAtMs }) => ({
                from: toName(from),
                to: toName(to),
                afterMs: atMs - send.atMs,
                arrivedAfterMs: toAfterMs(send, arrivedAtMs)
            }));
}

function toAfterMs({ atMs: sentAtMs }: EdgeTrialSendRecord, atMs: number | undefined): number | undefined {
    return atMs === undefined ? undefined : atMs - sentAtMs;
}
