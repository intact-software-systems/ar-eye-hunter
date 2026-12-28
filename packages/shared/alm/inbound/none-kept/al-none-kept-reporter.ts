import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../../al-contracts/al-contract.ts';
import { prepareALNackControlMessage, type ALNackRefusedChannel } from '../../../al-contracts/al-control.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { ALNoneKeptStreams } from './al-none-kept-streams.ts';
import { isALExpiredCopy, toALUnreceiptedLiveStream } from './to-al-unreceipted-live-stream.ts';

export namespace ALNoneKeptReporter {
    export interface Dependencies {
        readonly selfPeerId: string;
        /** The clock reads the server's time, as the admission's does: a report says how far past a deadline a value came. */
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly newControlId: () => string;
        /** Spreads the repeats; from 0 up to but not including 1. */
        readonly random: () => number;
        /** Whether the report was handed to an open socket; one that was not stays due and tries again at a later turn. */
        readonly send: (report: ALMessage) => boolean;
    }
}

/**
 * One page session's word to the origins whose unreceipted live values it keeps none of, because they come too late.
 * Every carrier's inbound runtime tells it what became of each arrival. It runs no timer: a report that waits for its
 * turn goes with the next refused copy whose origin is due.
 */
export class ALNoneKeptReporter {
    private readonly dependencies: ALNoneKeptReporter.Dependencies;
    private readonly streams: ALNoneKeptStreams;

    constructor(dependencies: ALNoneKeptReporter.Dependencies) {
        this.dependencies = dependencies;
        this.streams = new ALNoneKeptStreams(dependencies.random);
    }

    recordAdmission(msg: ALMessage, admission: ALInboundMessageRuntime.Admission): void {
        const isKept = admission.kind === 'admitted' || admission.kind === 'pending-admission';
        // A kept value ends a loss, so a page that holds none reads no stream for one: every value it shows comes here.
        if (isKept ? !this.streams.hasLosses() : !isALExpiredCopy(admission)) {
            return;
        }
        const stream = toALUnreceiptedLiveStream(msg, this.dependencies.selfPeerId);
        if (stream === undefined) {
            return;
        }
        if (isKept) {
            this.streams.recordKept(stream);
            return;
        }
        const refusedAtMs = this.dependencies.clock.nowMs();
        const deadlineMs = msg.constraints?.expiresAtMs;
        if (deadlineMs === undefined || deadlineMs > refusedAtMs) {
            return;
        }
        const report = this.streams.recordRefused(stream, { refusedAtMs, lateByMs: refusedAtMs - deadlineMs });
        if (report !== undefined && this.sendReport(report, refusedAtMs)) {
            this.streams.recordTold(report, refusedAtMs);
        }
    }

    /** A report that no message can carry counts as sent, so it does not take every turn from the others. */
    private sendReport(refusedChannel: ALNackRefusedChannel, nowMs: number): boolean {
        const { selfPeerId, newControlId, send } = this.dependencies;
        const msgId = newControlId();
        const { peerId } = refusedChannel.origins[0];
        const prepared = prepareALNackControlMessage(
            { v: AL_MESSAGE_ENVELOPE_VERSION, msgId, ts: nowMs, senderId: selfPeerId, traceId: msgId },
            {
                msgId,
                fromPeerId: selfPeerId,
                toPeerId: peerId,
                logicalRecipientPeerId: selfPeerId,
                originPeerId: peerId,
                reason: 'none-kept',
                observedAtEpochMs: nowMs,
                refusedChannel,
                proof: null
            }
        );
        return prepared.right === undefined || send(prepared.right);
    }
}
