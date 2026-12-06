import type {
    RallarServerWsSelectableMessage,
    RallarServerWsTopicDeclarations
} from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * The payload resource's UTF-8 byte limit that binds the message: the limit of the declaration it meets, else the
 * given one. Only the topic id and type id are read, so a sender can ask before it builds the message.
 */
export function resolveRallarServerWsMaxPayloadBytes(
    topics: readonly Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'typeId' | 'maxPayloadBytes'>[],
    message: RallarServerWsSelectableMessage,
    undeclaredMaxPayloadBytes: number
): number {
    return resolveRallarServerWsTopicDeclaration(topics, message)?.maxPayloadBytes ?? undeclaredMaxPayloadBytes;
}
