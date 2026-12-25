import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';

/** A relay forwarded a frame without a child whose channel is closed: it already keeps as many copies for it as it may. */
export interface ALOutboundRelayChildLeftOutDiagnostic extends ALMessageTrace {
    readonly kind: 'relay-child-left-out';
    /** The relayed frame's own id. */
    readonly msgId: string;
    readonly typeId: string;
    readonly childPeerId: string;
    /** The unsent copies this relay keeps for the child at most. */
    readonly limit: number;
}

export interface ALOutboundRelayLeftOutChildren {
    readonly childPeerIds: readonly string[];
    readonly limit: number;
}

export function writeALOutboundRelayChildLeftOutDiagnostics(
    diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined,
    message: ALMessage,
    { childPeerIds, limit }: ALOutboundRelayLeftOutChildren
): void {
    for (const childPeerId of childPeerIds) {
        writeALOutboundRuntimeDiagnostic(diagnostics, {
            kind: 'relay-child-left-out',
            msgId: message.id.msgId,
            typeId: message.payload.typeId,
            childPeerId,
            limit,
            ...toALMessageTrace(message)
        });
    }
}
