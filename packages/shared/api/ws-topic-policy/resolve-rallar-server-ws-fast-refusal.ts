import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '../../al-contracts/al-policy.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/** The settings that ask for nothing beyond what a fast message gets; it is refused with any other. */
const FAST_QOS: Readonly<Record<keyof ALQosPolicyRequest, readonly string[]>> = {
    delivery: ['best-effort'],
    forwarding: ['target'],
    repair: ['none'],
    ack: ['none'],
    expiry: ['ttl-only', 'expires-at', 'fresh-until'],
    retry: ['none'],
    dedup: ['msg-id'],
    supersedence: ['none'],
    fanout: ['all'],
    congestion: [],
    durability: ['volatile'],
    ownership: ['shared']
};

const QOS_ASPECTS = Object.keys(FAST_QOS) as readonly (keyof ALQosPolicyRequest)[];

/**
 * Why the WS server does not take the message as a fast one, or `undefined` when it does or the message is not fast. The
 * page asks before it sends and the server again on arrival, so a setting that a fast delivery cannot keep is an error
 * on both ends and is never left out in silence.
 */
export function resolveRallarServerWsFastRefusal(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics'>,
    message: ALMessage,
    serverPeerId: string
): string | undefined {
    if (!isALFastMessage(message)) {
        return undefined;
    }
    if (resolveRallarServerWsTopicDeclaration(declarations.topics, message)?.allowsFast !== true) {
        return `The server's topic policy does not allow a fast message on ${message.route.topicId}.`;
    }
    if (readALTargetGroupRef(message) === undefined) {
        return 'A fast message names no room; it goes only to members of the room it names.';
    }
    if (isALUnicastAddressedTo(message, serverPeerId)) {
        return 'A fast message is addressed to the server; it goes only to members of a room.';
    }
    const setting = findUnsupportedSetting(message);
    return setting === undefined ? undefined : `A fast message does not support ${setting}.`;
}

function findUnsupportedSetting({ delivery, ordering, proof, qos }: ALMessage): string | undefined {
    if (delivery?.ack !== 'none') {
        return `ack '${delivery?.ack}'`;
    }
    if (delivery.ownership === 'exclusive') {
        return `ownership 'exclusive'`;
    }
    if (ordering !== undefined) {
        return 'ordering';
    }
    if (proof !== undefined) {
        return 'a publication proof';
    }
    const aspect = QOS_ASPECTS.find((name) => {
        const requested = qos?.[name];
        return requested !== undefined && !FAST_QOS[name].includes(requested.algo);
    });
    return aspect === undefined ? undefined : `qos ${aspect} '${qos?.[aspect]?.algo}'`;
}
