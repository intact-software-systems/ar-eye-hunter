import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { toALMessageTrace } from '../../al-contracts/trace/to-al-message-trace.ts';
import {
    recordALInboundDiagnostic,
    type ALInboundConsumerInvocation,
    type ALInboundRuntimeDiagnosticsSink
} from '../../alm/inbound/al-inbound-runtime-diagnostics.ts';

export interface WsQueueBoxClientConsumerInvocation
    extends Pick<ALInboundConsumerInvocation, 'selection' | 'outcome' | 'beganAtMs' | 'settledAtMs'> {
    readonly message: ALMessage;
}

export function recordWsQueueBoxClientConsumerInvocation(
    diagnostics: ALInboundRuntimeDiagnosticsSink | undefined,
    { message, selection, outcome, beganAtMs, settledAtMs }: WsQueueBoxClientConsumerInvocation
): void {
    recordALInboundDiagnostic(diagnostics, {
        kind: 'consumer-invocation',
        msgId: message.id.msgId,
        typeId: message.payload.typeId,
        carrier: 'ws',
        selection,
        outcome,
        beganAtMs,
        settledAtMs,
        ...toALMessageTrace(message)
    });
}
