import type { EdgeTrialArm, EdgeTrialRefusedCopy, EdgeTrialSendRecord } from '../edge-trial-contract.ts';
import type { EdgeTrialMessageOutcome } from '../run/compute-edge-trial-message-outcomes.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';

export interface RefusedFirstCopyFigures {
    /** Of senders who stayed. */
    readonly messages: number;
    readonly pairs: number;
    readonly arrived: number;
    /** Of the two ends alone: no other way sends such a message again. */
    readonly byRetryOfEnds:
        | {
            /** Arrived before the message first went again after a wait. */
            readonly beforeFirstWaitEnded: number;
            /** Of those, the ones that a copy brought which went again. */
            readonly broughtByRetry: number;
        }
        | undefined;
}

/**
 * The keys of the messages whose first copy RTC refused, as for `no-route`, before any of it was on a data channel.
 * Today's ways note the refusal with the message, which then has failed; the two ends note the retry that
 * follows it. Edge delivery notes its carrier's word, and with a server to hand over to the message as today's ways do.
 * The ways with the step refuse no message for want of a way: they hold it, and `computeHeldFirstCopyFigures` tells it.
 * Undefined when the two ends did not number their resends.
 *
 * The ways are not wholly alike in two things. A first copy that waits for a full channel is refused under the two ends
 * after a few tries, while today's ways let it wait on, and it counts as taken there. And the two ends note no retry for
 * a message whose players had all left by then, so it is missing here.
 */
export function computeRefusedFirstCopyKeys(
    { input: { arm }, participants }: EdgeTrialRun
): ReadonlySet<string> | undefined {
    if (participants.some(({ resends }) => resends.some(({ waitsOver }) => waitsOver === undefined))) {
        return undefined;
    }
    return new Set(
        participants.flatMap((sender) =>
            sender.sends.filter(({ audience }) => audience.length > 0)
                .filter((send) => isFirstCopyRefused(arm, sender, send)).map(({ key }) => key)
        )
    );
}

/** As `no-route`, and a room whose layout the page does not have yet. */
const NO_WAY = /"(no-route|not-yet-in-sync)"/;

/** Edge delivery's carrier found no way for the first copy, so that it waits for one as a held copy of the others does. */
export function hasFoundNoWay(sender: EdgeTrialParticipant, send: EdgeTrialSendRecord): boolean {
    return NO_WAY.test(findRefusedFirstCopy(sender, send)?.reason ?? '');
}

/**
 * Of edge delivery alone. A first copy that waited in the carrier for its channel is none, since the other ways hold such
 * a copy there too and count it as taken.
 */
function findRefusedFirstCopy(
    { edgeDelivery }: EdgeTrialParticipant,
    { msgId }: EdgeTrialSendRecord
): EdgeTrialRefusedCopy | undefined {
    return edgeDelivery?.refusedCopies.find((copy) => copy.msgId === msgId && copy.number === 1);
}

function isFirstCopyRefused(
    arm: EdgeTrialArm,
    sender: EdgeTrialParticipant,
    send: EdgeTrialSendRecord
): boolean {
    if (findRefusedFirstCopy(sender, send) !== undefined) {
        return true;
    }
    const { resends, framesSent } = sender;
    const { key, msgId, handedOver } = send;
    const isOfEnds = arm.startsWith('ends-');
    const next = isOfEnds ? resends.find((resend) => resend.key === key) : undefined;
    // A send that failed at the call has no id under today's ways and edge delivery; the two ends never note one.
    const isRefused = isOfEnds ? next?.waitsOver === 0 : msgId === undefined || handedOver !== undefined;
    return isRefused && !framesSent.some(({ keys, atMs }) => keys.includes(key) && atMs < (next?.atMs ?? Infinity));
}

export function computeRefusedFirstCopyFigures(
    { input: { arm }, participants }: EdgeTrialRun,
    outcomes: readonly EdgeTrialMessageOutcome[],
    refusedKeys: ReadonlySet<string>
): RefusedFirstCopyFigures {
    const refused = outcomes.filter(({ key }) => refusedKeys.has(key));
    const firstAfterWait = new Map(
        participants.flatMap(({ resends }) => resends).filter(({ waitsOver }) => waitsOver !== 0).toReversed()
            .map(({ key, atMs }) => [key, atMs])
    );
    const arrivals = refused.flatMap(({ key, sentAtMs, pairOutcomes }) =>
        pairOutcomes.flatMap(({ arrival }) =>
            arrival === undefined ? [] : [{
                way: arrival.way,
                isBeforeWaitEnded: sentAtMs + arrival.afterMs < (firstAfterWait.get(key) ?? Infinity)
            }]
        )
    );
    const before = arrivals.filter(({ isBeforeWaitEnded }) => isBeforeWaitEnded);
    return {
        messages: refused.length,
        pairs: refused.reduce((sum, { pairs }) => sum + pairs, 0),
        arrived: arrivals.length,
        byRetryOfEnds: arm.startsWith('ends-')
            ? {
                beforeFirstWaitEnded: before.length,
                broughtByRetry: before.filter(({ way }) => way === 'resend').length
            }
            : undefined
    };
}
