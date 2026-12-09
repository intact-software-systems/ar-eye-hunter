import type { ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import type { ALDeliveryState } from '../../delivery/al-delivery-lifecycle.ts';

/**
 * The terminal state a send a reload resumed with a WS fallback reached (P4), in the page that resumed it: no handle
 * exists for such a send, so this is where its outcome is read (ruling 4).
 */
export interface ALOutboundResumedSendOutcomeDiagnostic extends ALMessageTrace {
    readonly kind: 'resumed-send-outcome';
    readonly msgId: string;
    readonly state: ALDeliveryState;
    readonly atMs: number;
}

/**
 * A stored row the read of the resumed sends refused (P4), such as one another build wrote: that row is skipped, as a
 * corrupt record of its own message, and every other row is still read and handed over.
 */
export interface ALOutboundResumedSendRefusedDiagnostic {
    readonly kind: 'resumed-send-refused';
    /** The store key of the refused row. */
    readonly key: string;
    readonly reason: string;
    readonly atMs: number;
}

/** What the page that resumed a send with a WS fallback states about it (P4). */
export type ALOutboundResumedSendDiagnostic =
    | ALOutboundResumedSendOutcomeDiagnostic
    | ALOutboundResumedSendRefusedDiagnostic;
