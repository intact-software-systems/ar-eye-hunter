import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { toALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';
import type { ALOutboundCongestionDrop } from './to-al-outbound-congestion-drop.ts';

export interface WriteALOutboundCongestionDropInput {
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
    readonly atMs: number;
    /** Undefined for a plan that no congestion decision dropped, of which nothing is written. */
    readonly drop: ALOutboundCongestionDrop | undefined;
}

/** A message whose plan the congestion policy dropped at its admission. */
export function writeALOutboundCongestionDrop({ drop, message, ...input }: WriteALOutboundCongestionDropInput): void {
    if (drop === undefined) {
        return;
    }
    writeALOutboundRuntimeDiagnostic(input.diagnostics, {
        kind: 'congestion',
        carrier: input.carrier,
        cause: drop.cause,
        action: 'drop',
        priority: drop.priority,
        msgId: message.id.msgId,
        atMs: input.atMs,
        ...toALMessageTrace(message)
    });
}
