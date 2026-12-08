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
