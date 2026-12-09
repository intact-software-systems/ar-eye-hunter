import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import {
    normalizeALQosPolicy,
    resolveALQosNormalizationInput,
    type ALQosInputProvider
} from '../../../al-contracts/al-policy.ts';
import { toALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';

export interface WriteALOutboundCongestionDeferralInput {
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
    readonly atMs: number;
    readonly selfPeerId: string;
    /** The carrier's provider, so the deferral names the priority its planner read. */
    readonly qosProvider: ALQosInputProvider;
}

/**
 * A message its carrier holds back at submission because its channel or socket cannot take it now: every held
 * message of the page, relay forwards and controls included, not only this session's own sends.
 */
export function writeALOutboundCongestionDeferral(input: WriteALOutboundCongestionDeferralInput): void {
    const { message } = input;
    const policy = normalizeALQosPolicy(
        message,
        resolveALQosNormalizationInput(
            message,
            { direction: 'outbound', selfPeerId: input.selfPeerId },
            input.qosProvider
        )
    );
    writeALOutboundRuntimeDiagnostic(input.diagnostics, {
        kind: 'congestion',
        carrier: input.carrier,
        cause: 'backpressured',
        action: 'defer',
        priority: policy.effective.congestion.opts.priority,
        msgId: message.id.msgId,
        atMs: input.atMs,
        ...toALMessageTrace(message)
    });
}
