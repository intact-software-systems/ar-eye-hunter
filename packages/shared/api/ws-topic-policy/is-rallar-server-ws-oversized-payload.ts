import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsMaxPayloadBytes } from './resolve-rallar-server-ws-max-payload-bytes.ts';

/**
 * Whether the payload resource's UTF-8 bytes exceed the limit the message is held to
 * (`resolveRallarServerWsMaxPayloadBytes`). A limit that is not a number admits nothing.
 */
export function isRallarServerWsOversizedPayload(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics' | 'maxPayloadBytes'>,
    message: ALMessage
): boolean {
    const maxPayloadBytes = resolveRallarServerWsMaxPayloadBytes(declarations, message);
    return !(computeUtf8ByteLength(message.payload.resource) <= maxPayloadBytes);
}
