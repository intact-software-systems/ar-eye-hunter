import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeRallarServerWsFanouts } from './compute-rallar-server-ws-fanouts.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** Whether the WS server sends the message live and stores no copy of it; one it fans out nowhere is not sent live. */
export function isRallarServerWsLiveOnlyMessage(
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage,
    serverPeerId: string
): boolean {
    const fanouts = computeRallarServerWsFanouts(declarations, message, serverPeerId);
    return fanouts.includes('live-only') && !fanouts.includes('outbox');
}
