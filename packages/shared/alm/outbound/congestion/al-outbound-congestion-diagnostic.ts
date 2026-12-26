import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALCongestionCause } from '../../../al-contracts/al-policy.ts';
import type { ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';

/**
 * One congestion decision: `drop` at the admission of this session's own send, `defer` at a submission its
 * channel or socket could not take, of any message the page holds there, relay forwards and controls included, and
 * `hand-over` by a fallback strategy that moved a congested leg of its own send to the other carrier.
 */
export interface ALOutboundCongestionDiagnostic extends ALMessageTrace {
    readonly kind: 'congestion';
    readonly carrier: ALDeliveryCarrier;
    readonly cause: ALCongestionCause;
    readonly action: 'drop' | 'defer' | 'hand-over';
    readonly priority: number;
    readonly msgId: string;
    readonly atMs: number;
}
