import { EDGE_TRIAL_TTL_MS, type EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialDrop, EdgeTrialDropKind, EdgeTrialRun } from './run-edge-trial.ts';

/** How long after a page is back a hand-over that names it still counts as near its drop: one resend of the server. */
const NEAR_AFTER_MS = 2_000;
/** How soon after its send a page's own connections go for the send to count as cut off: about one message's interval. */
const JUST_AFTER_SEND_MS = 1_000;

/**
 * `undelivered-outside`: told expired or failed, and every page still missing in the receipt is recorded outside.
 * `acknowledged-outside`: told acknowledged beside a page recorded outside. `undelivered` and `acknowledged` are the rest.
 */
export type EdgeTrialDropEndKind = 'undelivered-outside' | 'acknowledged-outside' | 'undelivered' | 'acknowledged';

export interface EdgeTrialDropEnd {
    readonly kind: EdgeTrialDropEndKind;
    /** How the message went: the server got it after RTC's leg ended, or at once since RTC refused it, or never. */
    readonly way: 'after-rtc' | 'at-once' | 'rtc-alone';
    /** The drop of a page that had not confirmed at the hand-over; undefined for a message apart from every drop. */
    readonly near: EdgeTrialDropKind | undefined;
    /** Pages of the message's audience that never got it. Nobody leaves for good in such a run. */
    readonly neverGotIt: number;
    /** Of those, the pages whose own connections held for as long as the message lived. */
    readonly neverGotItUncut: number;
    /** The last receipt still waits for a page that had confirmed over RTC before the hand-over. */
    readonly askedAgain: boolean;
    readonly senderCutAfterSend: boolean;
}

/** What each message's sender was told, beside what became of it; one still open at the reading is left out. */
export function computeEdgeTrialDropEnds(run: EdgeTrialRun): readonly EdgeTrialDropEnd[] {
    const keysBySession = new Map(
        run.participants.map(({ sessionId, receipts }) => [sessionId, new Set(receipts.map(({ key }) => key))])
    );
    const nameBySession = new Map(run.participants.map(({ sessionId, name }) => [sessionId, name]));
    return run.participants.flatMap(({ name, sends }) => sends.map((send) => ({ name, send })))
        .filter(({ send }) => send.audience.length > 0).flatMap(({ name, send }) => {
            const kind = resolveEndKind(send);
            const without = send.audience.filter((id) => keysBySession.get(id)?.has(send.key) === false);
            return kind === undefined ? [] : [{
                kind,
                way: resolveWay(send),
                near: findNearDrop(send, run)?.kind,
                neverGotIt: without.length,
                neverGotItUncut: without.filter((id) => !isCutWhileAlive(nameBySession.get(id)!, send, run)).length,
                askedAgain: isAskedAgain(send),
                senderCutAfterSend: run.drops.some((drop) =>
                    drop.name === name && drop.fromMs >= send.atMs && drop.fromMs <= send.atMs + JUST_AFTER_SEND_MS
                )
            }];
        });
}

function isCutWhileAlive(name: string, { atMs }: EdgeTrialSendRecord, { drops }: EdgeTrialRun): boolean {
    return drops.some((drop) => drop.name === name && drop.untilMs >= atMs && drop.fromMs <= atMs + EDGE_TRIAL_TTL_MS);
}

function resolveWay({ handedOver }: EdgeTrialSendRecord): EdgeTrialDropEnd['way'] {
    if (handedOver === undefined) {
        return 'rtc-alone';
    }
    return handedOver.reason === 'no-route' || handedOver.reason === 'rate-limited' ? 'at-once' : 'after-rtc';
}

function isAskedAgain({ handedOver, receipt }: EdgeTrialSendRecord): boolean {
    const unconfirmed = handedOver?.unconfirmed;
    return unconfirmed !== undefined &&
        (receipt?.unconfirmed.some((sessionId) => !unconfirmed.includes(sessionId)) ?? false);
}

function resolveEndKind({ state, receipt }: EdgeTrialSendRecord): EdgeTrialDropEndKind | undefined {
    const hasOutside = (receipt?.outside.length ?? 0) > 0;
    if (state === 'acknowledged') {
        return hasOutside ? 'acknowledged-outside' : 'acknowledged';
    }
    if (state !== 'expired' && state !== 'failed') {
        return undefined;
    }
    return hasOutside && receipt?.unconfirmed.length === 0 ? 'undelivered-outside' : 'undelivered';
}

function findNearDrop(
    { handedOver }: EdgeTrialSendRecord,
    { drops, participants }: EdgeTrialRun
): EdgeTrialDrop | undefined {
    if (handedOver === undefined) {
        return undefined;
    }
    const { atMs, unconfirmed = [] } = handedOver;
    const names = participants.filter(({ sessionId }) => unconfirmed.includes(sessionId)).map(({ name }) => name);
    return drops.find((drop) =>
        names.includes(drop.name) && atMs >= drop.fromMs && atMs <= drop.untilMs + NEAR_AFTER_MS
    );
}
