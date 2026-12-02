import type { ALMessage } from '../al-contracts/al-contract.ts';
import { toALSequenceMintTrackKey } from '../al-contracts/al-runtime.ts';
import type { ALOutboundAdmissionStore } from '../alm/outbound/admission/al-outbound-admission-store.ts';
import { AL_ORDERING_REPORT_WAIT_MS } from '../alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
import { isALOutboundSequencedRoomSend } from '../alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import type { Timers } from '../resilience/timers.ts';
import { readUntil } from '../resilience/timing/read-until.ts';

/** How often a send waiting for pending ordering reports reads the floor again. */
const RTC_ORDERING_REPORT_POLL_MS = 25;

export namespace RtcOrderingReportWait {
    export interface Input {
        /** Bounds an own sequenced room send's wait for the WS leg's pending ordering reports. */
        readonly timers: Timers;
        readonly outboundRuntime: {
            readonly admissionStore: Pick<ALOutboundAdmissionStore<unknown>, 'readPendingReportSeqs'>;
        };
        readonly connectionService: { readonly input: { readonly sessionId: string; }; };
    }
}

/**
 * The RTC origin's wait for the WS leg's pending ordering reports (P2, ruling 3). An own unsequenced room send whose
 * track has a WS-leg sequence with its report pending reads the floor until the report lands or
 * `AL_ORDERING_REPORT_WAIT_MS` passes, so its admission stamps the exact record rather than the floor. A recipient
 * cannot deliver the send before the pending one anyway, which reaches it over WS at about the time its report reaches
 * this origin. A read that fails ends the wait: the admission then stamps the floor.
 */
export class RtcOrderingReportWait {
    readonly #input: RtcOrderingReportWait.Input;

    constructor(input: RtcOrderingReportWait.Input) {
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
                    intervalMs: RTC_ORDERING_REPORT_POLL_MS,
                    deadlineAtMs,
                    read: async () => await outboundRuntime.admissionStore.readPendingReportSeqs(trackKey),
                    accept: (pending) => pending.length === 0
                });
            }
            catch (error) {
                console.warn(`RTC sends on track ${trackKey} stopped waiting for ordering reports: ${String(error)}`);
            }
        }));
    }
}
