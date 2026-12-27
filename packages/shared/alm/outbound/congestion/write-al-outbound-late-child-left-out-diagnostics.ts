import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';

/**
 * A session sent its own frame, or forwarded another's, without a child whose channel is closed: it already keeps as
 * many copies for it as it may.
 */
export interface ALOutboundLateChildLeftOutDiagnostic extends ALMessageTrace {
    readonly kind: 'late-child-left-out';
    /** The frame's own id. */
    readonly msgId: string;
    readonly typeId: string;
    readonly childPeerId: string;
    /** The unsent copies this session keeps for the child at most. */
    readonly limit: number;
}

export interface ALOutboundLeftOutLateChildren {
    readonly childPeerIds: readonly string[];
    readonly limit: number;
}

export function writeALOutboundLateChildLeftOutDiagnostics(
    diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined,
    message: ALMessage,
    { childPeerIds, limit }: ALOutboundLeftOutLateChildren
): void {
    for (const childPeerId of childPeerIds) {
        writeALOutboundRuntimeDiagnostic(diagnostics, {
            kind: 'late-child-left-out',
            msgId: message.id.msgId,
            typeId: message.payload.typeId,
            childPeerId,
            limit,
            ...toALMessageTrace(message)
        });
    }
}
