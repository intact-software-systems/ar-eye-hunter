import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialDrop, EdgeTrialDropKind, EdgeTrialRun } from './run-edge-trial.ts';

/** How long after a page is back a hand-over that names it still counts as near its drop: one resend of the server. */
const NEAR_AFTER_MS = 2_000;

/**
 * `undelivered-outside`: told expired or failed, and every page still missing in the receipt is recorded outside.
 * `acknowledged-outside`: told acknowledged beside a page recorded outside. `undelivered` and `acknowledged` are the rest.
 */
export type EdgeTrialDropEndKind = 'undelivered-outside' | 'acknowledged-outside' | 'undelivered' | 'acknowledged';

export interface EdgeTrialDropEnd {
    readonly kind: EdgeTrialDropEndKind;
    /** RTC took the message and its leg ended; otherwise RTC refused it, or the server never got it. */
    readonly handedOverAfterRtc: boolean;
    /** The drop of a page that had not confirmed at the hand-over; undefined for a message apart from every drop. */
    readonly near: EdgeTrialDropKind | undefined;
    /** Pages of the message's audience that never got it. Nobody leaves for good in such a run. */
    readonly neverGotIt: number;
}

/** What each message's sender was told, beside what became of it; one still open at the reading is left out. */
export function computeEdgeTrialDropEnds(run: EdgeTrialRun): readonly EdgeTrialDropEnd[] {
    const keysBySession = new Map(
        run.participants.map(({ sessionId, receipts }) => [sessionId, new Set(receipts.map(({ key }) => key))])
    );
    return run.participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0).flatMap(
        (send) => {
            const kind = resolveEndKind(send);
            return kind === undefined ? [] : [{
                kind,
                handedOverAfterRtc: send.handedOver !== undefined && send.handedOver.reason !== 'no-route' &&
                    send.handedOver.reason !== 'rate-limited',
                near: findNearDrop(send, run)?.kind,
                neverGotIt: send.audience.filter((sessionId) =>
                    keysBySession.get(sessionId)?.has(send.key) === false
                ).length
            }];
        }
    );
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
