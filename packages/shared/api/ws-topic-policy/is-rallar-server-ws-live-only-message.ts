import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeRallarServerWsFanouts } from './compute-rallar-server-ws-fanouts.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** Whether the WS server sends every copy of the message live: a message it stores for any fanout, or fans out nowhere, is not. */
export function isRallarServerWsLiveOnlyMessage(
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage,
    serverPeerId: string
): boolean {
    const fanouts = computeRallarServerWsFanouts(declarations, message, serverPeerId);
    return fanouts.length > 0 && fanouts.every((fanout) => fanout === 'live-only');
}
