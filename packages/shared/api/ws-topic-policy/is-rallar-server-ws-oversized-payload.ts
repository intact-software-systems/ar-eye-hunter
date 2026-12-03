import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * Whether the payload resource's UTF-8 bytes exceed the limit of the declaration the message meets, else the given
 * limit. A declared limit binds every carrier; the WS server's own limit for an undeclared one is not advertised.
 */
export function isRallarServerWsOversizedPayload(
    topics: readonly Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'typeId' | 'maxPayloadBytes'>[],
    message: ALMessage,
    undeclaredMaxPayloadBytes = Number.POSITIVE_INFINITY
): boolean {
    const maxPayloadBytes = resolveRallarServerWsTopicDeclaration(topics, message)?.maxPayloadBytes ??
        undeclaredMaxPayloadBytes;
    return computeUtf8ByteLength(message.payload.resource) > maxPayloadBytes;
}
