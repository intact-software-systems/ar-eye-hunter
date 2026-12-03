import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALSequenceMintTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { Timers } from '../../../resilience/timers.ts';
import { readUntil } from '../../../resilience/timing/read-until.ts';
import type { ALOutboundAdmissionStore } from '../admission/al-outbound-admission-store.ts';
import { AL_ORDERING_REPORT_WAIT_MS } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import { isALOutboundSequencedRoomSend } from '../admission/sequencing/to-al-outbound-minting-plan.ts';

/** How often a send waiting for pending ordering reports reads the floor again. */
const AL_ORDERING_REPORT_POLL_MS = 25;

export namespace ALOutboundOrderingReportWait {
    export interface Input {
        /** Bounds an own sequenced room send's wait for the WS leg's pending ordering reports. */
        readonly timers: Timers;
        readonly outboundRuntime: {
            readonly admissionStore: Pick<ALOutboundAdmissionStore<never>, 'readPendingReportSeqs'>;
        };
        readonly connectionService: { readonly input: { readonly sessionId: string; }; };
    }
}

/**
 * The recording carrier's wait for the WS leg's pending ordering reports (P2, ruling 3), which the RTC origin runs
 * before an admission. An own unsequenced room send whose
 * track has a WS-leg sequence with its report pending reads the floor until the report lands or
 * `AL_ORDERING_REPORT_WAIT_MS` passes, so its admission stamps the exact record rather than the floor. A recipient
 * cannot deliver the send before the pending one anyway, which reaches it over WS at about the time its report reaches
 * this origin. A read that fails ends the wait: the admission then stamps the floor.
 */
export class ALOutboundOrderingReportWait {
    readonly #input: ALOutboundOrderingReportWait.Input;

    constructor(input: ALOutboundOrderingReportWait.Input) {
        this.#input = input;
    }

    async waitFor(msgs: readonly ALMessage[]): Promise<void> {
        const { timers, outboundRuntime, connectionService } = this.#input;
        const trackKeys = new Set(msgs.flatMap((msg) => {
            const trackKey = toALSequenceMintTrackKey(msg);
            return msg.id.senderId === connectionService.input.sessionId && trackKey !== undefined &&
                    isALOutboundSequencedRoomSend(msg)
                ? [trackKey]
                : [];
        }));
        const deadlineAtMs = timers.nowMs() + AL_ORDERING_REPORT_WAIT_MS;
        await Promise.all([...trackKeys].map(async (trackKey) => {
            try {
                await readUntil({
                    timers,
                    intervalMs: AL_ORDERING_REPORT_POLL_MS,
                    deadlineAtMs,
                    read: async () => await outboundRuntime.admissionStore.readPendingReportSeqs(trackKey),
                    accept: (pending) => pending.length === 0
                });
            }
            catch (error) {
                console.warn(`Sends on track ${trackKey} stopped waiting for ordering reports: ${String(error)}`);
            }
        }));
    }
}
