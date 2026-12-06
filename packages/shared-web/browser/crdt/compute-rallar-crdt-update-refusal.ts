import {
    isRallarCrdtLiveTransportScope,
    toRallarCrdtLiveTopicId
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
import { toALPayloadResource } from '@shared/al-contracts/to-al-payload-resource.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsMaxPayloadBytes } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-max-payload-bytes.ts';
import { RALLAR_CRDT_UPDATE_TYPE_ID, type RallarCrdtUpdateEnvelope } from '@shared/crdt/mod.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

export namespace ComputeRallarCrdtUpdateRefusal {
    export interface Input {
        /** The envelope as the page sends it: encrypted when the document is. */
        readonly update: RallarCrdtUpdateEnvelope;
        /** The topic policy the page read at its last connect; none before one. */
        readonly wsTopicPolicy: RallarServerWsTopicPolicy | undefined;
        /** The page's own message payload limit. */
        readonly maxMessagePayloadBytes: number;
    }
}

/**
 * The refusal of a local update whose send the page's message dispatch would refuse as oversized: the update is the
 * send's payload, serialized as the message's resource is and counted in the UTF-8 bytes both of the dispatch's
 * checks count, against the smaller of the update topic's limit (its declared limit, else the WS server's advertised
 * limit when the server carries the topic) and the page's own. The page's own limit is the only one that applies before
 * the page read a topic policy, to a document that no live carrier sends, and on a topic the server does not carry.
 */
export function computeRallarCrdtUpdateRefusal(
    input: ComputeRallarCrdtUpdateRefusal.Input
): RallarCrdtUpdateRefusal | undefined {
    const route = { topicId: toRallarCrdtLiveTopicId(input.update.document) };
    const serverMaxPayloadBytes = input.wsTopicPolicy === undefined ||
            !isRallarCrdtLiveTransportScope(input.update.document)
        ? Infinity
        : resolveRallarServerWsMaxPayloadBytes(input.wsTopicPolicy, {
            route,
            payload: { typeId: RALLAR_CRDT_UPDATE_TYPE_ID }
        });
    const maxPayloadBytes = Math.min(serverMaxPayloadBytes, input.maxMessagePayloadBytes);
    const payloadBytes = computeUtf8ByteLength(toALPayloadResource(input.update));
    return payloadBytes <= maxPayloadBytes
        ? undefined
        : { kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes };
}
