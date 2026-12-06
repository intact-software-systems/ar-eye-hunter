import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/**
 * Whether the message is a send on a topic its declaration scopes to a room whose targets carry no room `GroupRef`. A
 * bare room id, as a `room.` topic's route context, is not a room identity, so such a send names no room.
 */
export function isRallarServerWsRoomlessRoomTopicSend(
    declaration: Pick<RallarServerWsTopicDeclarations.Topic, 'scope'> | undefined,
    message: Pick<ALMessage, 'targets'>
): boolean {
    return declaration?.scope === 'room' && readALTargetGroupRef(message) === undefined;
}
