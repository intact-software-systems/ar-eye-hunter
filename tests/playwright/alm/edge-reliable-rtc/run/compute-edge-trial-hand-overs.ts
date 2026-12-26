import type { EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

export interface EdgeTrialHandOvers {
    /** RTC refused the message at once, so the server was the first carrier to take it. */
    readonly refusedByRtc: number;
    /** RTC took the message and its leg ended, by the receipt's budget or otherwise. */
    readonly afterRtc: number;
    /** Of those after RTC: every recipient had the message by then, and all of them were still there. */
    readonly allHadIt: number;
    /** Of those after RTC: every recipient still there had it, and one had left, whom the server cannot reach either. */
    readonly onlyLeaverMissing: number;
    /** Of those after RTC, recipients that had not confirmed to the sender; of them, those that had the message, and that had left. */
    readonly unconfirmed: number;
    readonly unconfirmedHadIt: number;
    readonly unconfirmedLeft: number;
}

/** What the messages handed to the server were handed over for. */
export function computeEdgeTrialHandOvers(run: EdgeTrialRun): EdgeTrialHandOvers {
    const kinds = run.participants.flatMap(({ sends }) => sends).flatMap((send) =>
        resolveHandOverKind(send, run) ?? []
    );
    const count = (kind: HandOverKind) => kinds.filter((each) => each === kind).length;
    const unconfirmed = run.participants.flatMap(({ sends }) => sends).flatMap((send) => toUnconfirmed(send, run));
    return {
        refusedByRtc: count('refused-by-rtc'),
        afterRtc: count('one-missing') + count('all-had-it') + count('only-leaver-missing'),
        allHadIt: count('all-had-it'),
        onlyLeaverMissing: count('only-leaver-missing'),
        unconfirmed: unconfirmed.length,
        unconfirmedHadIt: unconfirmed.filter(({ hadIt }) => hadIt).length,
        unconfirmedLeft: unconfirmed.filter(({ left }) => left).length
    };
}

type HandOverKind = 'refused-by-rtc' | 'one-missing' | 'all-had-it' | 'only-leaver-missing';

/** Why an RTC leg that was admitted ends; every other reason is a refusal at admission. */
const RTC_LEG_ENDS: readonly string[] = ['receipt-exhausted', 'not-ready', 'not-yet-in-sync-exhausted', 'track-order'];

function resolveHandOverKind(
    { key, audience, handedOver }: EdgeTrialSendRecord,
    run: EdgeTrialRun
): HandOverKind | undefined {
    if (handedOver === undefined) {
        return undefined;
    }
    if (!RTC_LEG_ENDS.includes(handedOver.reason)) {
        return 'refused-by-rtc';
    }
    const recipients = run.participants.filter(({ sessionId }) => audience.includes(sessionId));
    const present = recipients.filter(({ leftAtMs }) => leftAtMs === undefined || leftAtMs > handedOver.atMs);
    const allPresentHadIt = present.every(({ receipts }) =>
        receipts.some((receipt) => receipt.key === key && receipt.atMs <= handedOver.atMs)
    );
    if (!allPresentHadIt) {
        return 'one-missing';
    }
    return present.length === audience.length ? 'all-had-it' : 'only-leaver-missing';
}

function toUnconfirmed(
    { key, handedOver }: EdgeTrialSendRecord,
    run: EdgeTrialRun
): readonly { readonly hadIt: boolean; readonly left: boolean; }[] {
    if (handedOver?.unconfirmed === undefined || !RTC_LEG_ENDS.includes(handedOver.reason)) {
        return [];
    }
    const { atMs, unconfirmed } = handedOver;
    return run.participants.filter(({ sessionId }) => unconfirmed.includes(sessionId))
        .map(({ receipts, leftAtMs }) => ({
            hadIt: receipts.some((receipt) => receipt.key === key && receipt.atMs <= atMs),
            left: leftAtMs !== undefined && leftAtMs <= atMs
        }));
}
