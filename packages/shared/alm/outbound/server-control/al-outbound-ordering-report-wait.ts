import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALSequenceMintTrackKey } from '../../../al-contracts/al-runtime.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import { KeyedSerialRuns } from '../../../resilience/keyed-serial-runs.ts';
import type { Timers } from '../../../resilience/timers.ts';
import { readUntil } from '../../../resilience/timing/read-until.ts';
import type { ALOutboundAdmissionStore } from '../admission/al-outbound-admission-store.ts';
import { AL_ORDERING_REPORT_WAIT_MS } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import { isALOutboundSequencedRoomSend } from '../admission/sequencing/to-al-outbound-minting-plan.ts';

/** How often a send waiting for pending ordering reports reads the floor again. */
const AL_ORDERING_REPORT_POLL_MS = 25;

/**
 * How many tracks keep the sequence a wait already ran out on. Past it the oldest track's goes, and the next send on
 * that track waits for its pending report once more.
 */
const AL_ORDERING_REPORT_WAITED_OUT_TRACKS = 256;

/** How long one send holds its track's turn: its wait for reports, and as long again for its admission. */
const AL_ORDERING_REPORT_TURN_MS = 2 * AL_ORDERING_REPORT_WAIT_MS;

export namespace ALOutboundOrderingReportWait {
    export interface Input {
        /** Bounds an own sequenced room send's wait for the WS leg's pending ordering reports. */
        readonly timers: Timers;
        readonly admissionStore: Pick<ALOutboundAdmissionStore<never>, 'readPendingReportSeqs'>;
        /** The session whose own sends wait: a relayed send mints nothing here. */
        readonly sessionId: string;
    }
}

/**
 * The recording carrier's wait for the WS leg's pending ordering reports (P2, ruling 3), which the RTC origin runs
 * before an admission. An own sequenced room send whose track has a WS-leg sequence with its report pending reads the
 * floor until the report lands or `AL_ORDERING_REPORT_WAIT_MS` from its turn passes, so its admission stamps the exact
 * record rather than the floor. A recipient cannot deliver the send before the pending one anyway, which reaches it
 * over WS at about the time its report reaches this origin. A read that fails ends the wait: the admission then stamps
 * the floor.
 *
 * - The sends of one track take turns in call order, each through its wait and its admission, so a later send never
 *   finds the floor clear and mints before an earlier one still reading it. The admissions of one track contend for one
 *   head anyway, so the turns cost them nothing they did not already wait for. A turn is held for at most
 *   `AL_ORDERING_REPORT_TURN_MS`, so an admission that never settles holds the track's later sends no longer.
 * - A pending sequence is waited out once (limit 3): a wait that runs out remembers the highest sequence its first read
 *   found pending, and a later send on the track waits only for a sequence above it. Only the first read's sequences
 *   had the whole bound; one minted later in the wait is waited for again by the next send.
 */
export class ALOutboundOrderingReportWait {
    readonly #input: ALOutboundOrderingReportWait.Input;
    readonly #turns: KeyedSerialRuns<string>;
    readonly #waitedOutSeqs = new LatestRepository<string, number>({
        maxEntries: AL_ORDERING_REPORT_WAITED_OUT_TRACKS
    });

    constructor(input: ALOutboundOrderingReportWait.Input) {
        this.#input = input;
        this.#turns = new KeyedSerialRuns({ timers: input.timers, maxHoldMs: AL_ORDERING_REPORT_TURN_MS });
    }

    /**
     * Admits `msgs` once their tracks' pending reports landed or the wait bound passed, on each track's turn. A batch
     * of several tracks takes their turns in key order, so two batches never hold one each of the other's.
     */
    async admitAfterReports<T>(msgs: readonly ALMessage[], admit: () => Promise<T>): Promise<T> {
        const trackKeys = this.toOwnSequencedTrackKeys(msgs).toSorted();
        const waitThenAdmit = async (): Promise<T> => {
            const deadlineAtMs = this.#input.timers.nowMs() + AL_ORDERING_REPORT_WAIT_MS;
            await Promise.all(trackKeys.map(async (trackKey) => await this.waitOnTrack(trackKey, deadlineAtMs)));
            return await admit();
        };
        const onTurns = trackKeys.reduceRight<() => Promise<T>>(
            (inner, trackKey) => async () => await this.#turns.run(trackKey, inner),
            waitThenAdmit
        );
        return await onTurns();
    }

    private toOwnSequencedTrackKeys(msgs: readonly ALMessage[]): readonly string[] {
        return [
            ...new Set(msgs.flatMap((msg) => {
                const trackKey = toALSequenceMintTrackKey(msg);
                return msg.id.senderId === this.#input.sessionId && trackKey !== undefined &&
                        isALOutboundSequencedRoomSend(msg)
                    ? [trackKey]
                    : [];
            }))
        ];
    }

    private async waitOnTrack(trackKey: string, deadlineAtMs: number): Promise<void> {
        const { timers, admissionStore } = this.#input;
        const waitedOutSeq = this.#waitedOutSeqs.readAt(trackKey, timers.nowMs()) ?? 0;
        const isClear = (pending: readonly number[]): boolean => pending.every((seq) => seq <= waitedOutSeq);
        const read = async (): Promise<readonly number[]> => await admissionStore.readPendingReportSeqs(trackKey);
        try {
            const firstPending = await read();
            if (isClear(firstPending)) {
                return;
            }
            const outcome = await readUntil({
                timers,
                intervalMs: AL_ORDERING_REPORT_POLL_MS,
                deadlineAtMs,
                read,
                accept: isClear
            });
            if (outcome.kind === 'timed-out') {
                this.#waitedOutSeqs.acceptAt({
                    key: trackKey,
                    value: Math.max(waitedOutSeq, ...firstPending),
                    nowEpochMs: timers.nowMs()
                });
            }
        }
        catch (error) {
            console.warn(`Sends on track ${trackKey} stopped waiting for ordering reports: ${String(error)}`);
        }
    }
}
