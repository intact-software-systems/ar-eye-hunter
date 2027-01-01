import { isEdgeDeliveryArm, type EdgeTrialResendRecord } from '../edge-trial-contract.ts';
import { computeSenderHistories } from '../resend-wait/compute-message-histories.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../run/run-edge-trial.ts';
import { toFirstCopyTimes } from './to-first-copy-times.ts';

export interface ResendFigures {
    /** A receipt wait ran out. Of edge delivery also a copy that a receiver asked for. */
    readonly afterWait: number;
    /**
     * RTC had refused the copy before, so it is no resend by the count of either design. Of edge delivery the copies that
     * the carrier refused, each of which it offers again while the message lives.
     */
    readonly afterRefusal: number;
    /** Of a wait, for the message that had the most. */
    readonly mostOfOneMessage: number;
    /** The last one that followed a wait, over all messages; both undefined when there was none. */
    readonly latestAfterSendMs: number | undefined;
    /** From the message's first copy on a data channel, where the clock of most ways starts. */
    readonly latestAfterFirstCopyMs: number | undefined;
}

interface Resend {
    readonly key: string;
    readonly atMs: number;
}

/**
 * Edge delivery and the ledger of the two ends note their own resends, and the harness those that go as a message of their
 * own; the others of today's arms are read from what the carrier states.
 */
export function computeResendFigures(run: EdgeTrialRun): ResendFigures {
    const byLedger = run.participants.flatMap(({ resends }) => resends);
    const waited = toWaited(byLedger, run.input.maxResends);
    const isOfEdgeDelivery = isEdgeDeliveryArm(run.input.arm);
    // Edge delivery states its resends as today's carrier does too.
    const byCarrier = isOfEdgeDelivery ? [] : computeSenderHistories(run).flatMap(({ messages }) => messages);
    // A later copy of edge delivery may also follow one that waited in the carrier, which nobody had refused.
    const afterRefusalByLedger = isOfEdgeDelivery
        ? run.participants.flatMap(({ edgeDelivery }) => edgeDelivery?.refusedCopies ?? []).length
        : byLedger.length - waited.length;
    const resends: readonly Resend[] = [
        ...waited,
        ...run.participants.flatMap(toNarrowResends),
        ...byCarrier.flatMap(({ key, sentAtMs, resends: ofMessage }) =>
            ofMessage.map(({ afterMs }) => ({ key, atMs: sentAtMs + afterMs }))
        )
    ];
    const sentAtMs = new Map(run.participants.flatMap(({ sends }) => sends.map(({ key, atMs }) => [key, atMs])));
    return {
        afterWait: resends.length,
        afterRefusal: afterRefusalByLedger +
            byCarrier.reduce((sum, { repairedAfterMs }) => sum + repairedAfterMs.length, 0),
        mostOfOneMessage: toLargest([...Map.groupBy(resends, ({ key }) => key).values()].map((all) => all.length)) ?? 0,
        latestAfterSendMs: toLatestAfterMs(resends, sentAtMs),
        latestAfterFirstCopyMs: toLatestAfterMs(resends, toFirstCopyTimes(run.participants))
    };
}

/**
 * A copy that was refused goes again until one is sent, and the ledger counts them all as one resend. The rooms with one
 * resend at most were recorded without its number.
 */
function toWaited(resends: readonly EdgeTrialResendRecord[], maxResends: number): readonly Resend[] {
    return [...Map.groupBy(resends, ({ key }) => key).values()].flatMap((ofMessage) =>
        ofMessage.some(({ waitsOver }) => waitsOver === undefined)
            ? ofMessage.slice(0, maxResends)
            : [
                ...Map.groupBy(ofMessage.filter(({ waitsOver }) => waitsOver !== 0), ({ waitsOver }) => waitsOver)
                    .values()
            ]
                .map(([first]) => first!)
    );
}

function toNarrowResends({ sends, narrowResends = [] }: EdgeTrialParticipant): readonly Resend[] {
    const keyByMessage = new Map(sends.map(({ msgId, key }) => [msgId, key]));
    return narrowResends.flatMap(({ msgId, atMs }) => {
        const key = keyByMessage.get(msgId);
        return key === undefined ? [] : [{ key, atMs }];
    });
}

function toLatestAfterMs(resends: readonly Resend[], startedAtMs: ReadonlyMap<string, number>): number | undefined {
    return toLargest(resends.flatMap(({ key, atMs }) => {
        const fromMs = startedAtMs.get(key);
        return fromMs === undefined ? [] : atMs - fromMs;
    }));
}

function toLargest(values: readonly number[]): number | undefined {
    return values.reduce<number | undefined>((largest, value) => Math.max(largest ?? value, value), undefined);
}
