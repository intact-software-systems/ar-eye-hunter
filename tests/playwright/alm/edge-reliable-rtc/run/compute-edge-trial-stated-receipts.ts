import type { EdgeTrialRun } from './run-edge-trial.ts';

export interface EdgeTrialStatedReceipts {
    /** Recipients a sender was told had confirmed, whose page never got the message. */
    readonly confirmedWithoutIt: number;
    /** Messages told acknowledged whose receipt leaves out a recipient still in the audience. */
    readonly acknowledgedNotNamingAll: number;
    /** Messages told undelivered although nobody was left unconfirmed: each missing one was recorded outside the audience. */
    readonly undeliveredWithNobodyMissing: number;
    /** Messages told acknowledged of which all that had not confirmed at the hand-over ended outside the audience. */
    readonly acknowledgedByOutside: number;
}

/** Whether today's receipts, joined over both carriers, name whom they should. */
export function computeEdgeTrialStatedReceipts({ participants }: EdgeTrialRun): EdgeTrialStatedReceipts {
    const keysBySession = new Map(
        participants.map(({ sessionId, receipts }) => [sessionId, new Set(receipts.map(({ key }) => key))])
    );
    const told = participants.flatMap(({ sends }) => sends).flatMap((send) =>
        send.receipt === undefined ? [] : [{ ...send, receipt: send.receipt }]
    );
    return {
        confirmedWithoutIt: told.reduce(
            (sum, { key, receipt }) =>
                sum + receipt.confirmed.filter((sessionId) => keysBySession.get(sessionId)?.has(key) === false).length,
            0
        ),
        acknowledgedNotNamingAll: told.filter(({ state, audience, receipt }) =>
            state === 'acknowledged' &&
            !audience.every((sessionId) => receipt.confirmed.includes(sessionId) || receipt.outside.includes(sessionId))
        ).length,
        undeliveredWithNobodyMissing:
            told.filter(({ state, receipt }) =>
                (state === 'expired' || state === 'failed') && receipt.outside.length > 0 &&
                receipt.unconfirmed.length === 0
            ).length,
        acknowledgedByOutside:
            told.filter(({ state, handedOver, receipt }) =>
                state === 'acknowledged' && handedOver?.unconfirmed !== undefined && receipt.outside.length > 0 &&
                handedOver.unconfirmed.every((sessionId) => receipt.outside.includes(sessionId))
            ).length
    };
}
