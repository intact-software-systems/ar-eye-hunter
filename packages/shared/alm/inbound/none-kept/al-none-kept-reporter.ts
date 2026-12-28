import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../../al-contracts/al-contract.ts';
import { prepareALNackControlMessage, type ALNackRefusedChannel } from '../../../al-contracts/al-control.ts';
import { AL_NONE_KEPT_MAX_LATE_MS } from '../../../al-contracts/none-kept/decode-al-nack-refused-channel.ts';
import type { Timers } from '../../../resilience/timers.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { AL_NONE_KEPT_DEFAULT_LIMITS, ALNoneKeptStreams } from './al-none-kept-streams.ts';
import { isALExpiredUnkeptCopy, toALUnreceiptedLiveStream } from './to-al-unreceipted-live-stream.ts';

export namespace ALNoneKeptReporter {
    export interface Dependencies {
        readonly selfPeerId: string;
        /** The clock reads the server's time, as the admission's does: a report says how far past a deadline a value came. */
        readonly timers: Timers;
        readonly newControlId: () => string;
        /** Spreads the repeats; from 0 up to but not including 1. */
        readonly random: () => number;
        /** Whether the report was handed to an open socket; one that was not stays due and tries again at a later turn. */
        readonly send: (report: ALMessage) => boolean;
    }
}

/**
 * One page session's word to the origins whose unreceipted live values it keeps none of, because they come too late.
 * Every carrier's inbound runtime tells it what became of each arrival. Its timer runs only while a report waits for its
 * turn, and a page that has refused nothing holds nothing here.
 */
export class ALNoneKeptReporter {
    private readonly dependencies: ALNoneKeptReporter.Dependencies;
    private readonly streams: ALNoneKeptStreams;
    private cancelLook: (() => void) | undefined;
    private disposed = false;

    constructor(dependencies: ALNoneKeptReporter.Dependencies) {
        this.dependencies = dependencies;
        this.streams = new ALNoneKeptStreams({
            limits: AL_NONE_KEPT_DEFAULT_LIMITS,
            selfPeerId: dependencies.selfPeerId,
            random: dependencies.random
        });
    }

    /** A copy says nothing when the store still knew its value as kept or replaced, whether it came in time or late. */
    recordAdmission(msg: ALMessage, admission: ALInboundMessageRuntime.Admission): void {
        const isKept = admission.kind === 'admitted' || admission.kind === 'pending-admission';
        const isRefused = isALExpiredUnkeptCopy(admission);
        if (this.disposed || !(isRefused || (isKept && this.streams.size() > 0))) {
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
        const refusedAtMs = this.dependencies.timers.nowMs();
        const deadlineMs = msg.constraints?.expiresAtMs;
        if (deadlineMs === undefined || deadlineMs > refusedAtMs) {
            return;
        }
        const lateByMs = Math.min(refusedAtMs - deadlineMs, AL_NONE_KEPT_MAX_LATE_MS);
        const isDue = this.streams.recordRefused(stream, { refusedAtMs, lateByMs });
        if (isDue && this.cancelLook === undefined) {
            this.look();
        }
    }

    dispose(): void {
        this.disposed = true;
        this.cancelLook?.();
        this.cancelLook = undefined;
    }

    private look(): void {
        const { timers } = this.dependencies;
        const nowMs = timers.nowMs();
        const { report, lookAgainAtMs } = this.streams.takeDueReport(nowMs);
        if (lookAgainAtMs !== undefined) {
            this.cancelLook = timers.schedule(() => {
                this.cancelLook = undefined;
                this.look();
            }, lookAgainAtMs - nowMs);
        }
        if (report !== undefined && this.sendReport(report, nowMs)) {
            this.streams.recordTold(report, nowMs);
        }
    }

    /** A report that no message can carry counts as sent, so it does not stand before the others at every turn. */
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
