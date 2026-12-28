import type { ALControlIdentityConflict } from '../../delivery/al-control-identity-conflict.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundControlReplayResult } from './al-inbound-control-admission.ts';

export interface ToALControlReplayOutcomeInput {
    readonly replayed: ALInboundControlReplayResult;
    readonly handedOver: void | ALInboundMessageRuntime.UnpersistedControl | ALControlIdentityConflict;
    /** The lane ended by the time its hand-over answered: an outbound owner that ended with it may have taken nothing. */
    readonly isLaneEnded: boolean;
}

/** How a replay's claim ends: tried again while its outbound owner may not have the control. */
export function toALControlReplayOutcome(input: ToALControlReplayOutcomeInput): ALWorkOutcome {
    return input.isLaneEnded || input.handedOver?.kind === 'storage-unavailable'
        ? { status: 'retry' }
        : input.replayed.outcome;
}
