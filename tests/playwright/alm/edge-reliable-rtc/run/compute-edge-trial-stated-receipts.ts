import type { EdgeTrialRun } from './run-edge-trial.ts';

export interface EdgeTrialStatedReceipts {
    /** Recipients a sender was told had confirmed, whose page never got the message. */
    readonly confirmedWithoutIt: number;
    /** Messages told acknowledged whose receipt leaves out one of the recipients they were sent to. */
    readonly acknowledgedNotNamingAll: number;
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
        acknowledgedNotNamingAll:
            told.filter(({ state, audience, receipt }) =>
                state === 'acknowledged' && !audience.every((sessionId) => receipt.confirmed.includes(sessionId))
            ).length
    };
}
