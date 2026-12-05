import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import { isRallarServerWsCarriedTopic } from './is-rallar-server-ws-carried-topic.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * Whether the payload resource's UTF-8 bytes exceed the limit of the declaration the message meets, else the WS
 * server's own limit on a topic it carries, else none: a topic the server does not carry is a peer-only topic, which
 * its own limit never binds. A limit that is not a number admits nothing, as the WS ingress always answered one.
 */
export function isRallarServerWsOversizedPayload(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics' | 'maxPayloadBytes'>,
    message: ALMessage
): boolean {
    const maxPayloadBytes = resolveRallarServerWsTopicDeclaration(declarations.topics, message)?.maxPayloadBytes ??
        (isRallarServerWsCarriedTopic(declarations, message) ? declarations.maxPayloadBytes : Infinity);
    return !(computeUtf8ByteLength(message.payload.resource) <= maxPayloadBytes);
}
