import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * Whether the payload resource's UTF-8 bytes exceed the limit of the declaration the message meets, else the given
 * limit: the WS server's own, which is not advertised, or none (`Infinity`) at a page, where only a declared limit
 * binds. A limit that is not a number admits nothing, as the WS ingress always answered one.
 */
export function isRallarServerWsOversizedPayload(
    topics: readonly Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'typeId' | 'maxPayloadBytes'>[],
    message: ALMessage,
    undeclaredMaxPayloadBytes: number
): boolean {
    const maxPayloadBytes = resolveRallarServerWsTopicDeclaration(topics, message)?.maxPayloadBytes ??
        undeclaredMaxPayloadBytes;
    return !(computeUtf8ByteLength(message.payload.resource) <= maxPayloadBytes);
}
