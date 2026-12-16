import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALInboundOrderingSkipReason } from '../al-inbound-runtime-diagnostics.ts';
import type { ALInboundResyncCursor } from './al-inbound-resync-required.ts';

/** One sender's ordered conversation as a receiver tracks it: its ordering key in one epoch. */
export interface ALInboundOrderingConversation {
    readonly orderingKey: string;
    readonly senderId: string;
    readonly epoch: number;
}

/**
 * Where a browser session's ordered conversation broke: it skipped `fromSeq..throughSeq` and delivered on in order
 * (D1109), or it can no longer order the sender's messages and the application must read the state again.
 */
export type ALInboundOrderingTrackBreak =
    | (
        & Readonly<{
            kind: 'skipped';
            fromSeq: number;
            throughSeq: number;
            reason: ALInboundOrderingSkipReason;
            carrier: ALDeliveryCarrier;
        }>
        & ALInboundOrderingConversation
    )
    | (Readonly<{ kind: 'resync-required'; }> & ALInboundResyncCursor);
