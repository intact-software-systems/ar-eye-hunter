import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '../../al-contracts/al-policy.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import { isRallarServerWsCarriedTopic } from './is-rallar-server-ws-carried-topic.ts';
import { matchesRallarServerWsSelector } from './matches-rallar-server-ws-selector.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/** An application makes up a topic under one of these, and so lets fast messages pass on it (D1522). */
const FAST_WS_TOPIC_PREFIXES = ['room.fast.', 'app.fast.'] as const;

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
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage,
    serverPeerId: string
): string | undefined {
    if (!isALFastMessage(message)) {
        return undefined;
    }
    if (!allowsRallarServerWsFastMessage(declarations, message)) {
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

/**
 * A declaration that meets the message decides alone, so a check it makes is never passed by. Without one the topic's name
 * allows it, where the server carries the topic, sends its messages live and has no proxy route to run first: what a
 * declaration has to meet to allow it.
 */
function allowsRallarServerWsFastMessage(
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage
): boolean {
    const declaration = resolveRallarServerWsTopicDeclaration(declarations.topics, message);
    if (declaration !== undefined) {
        return declaration.allowsFast === true;
    }
    return FAST_WS_TOPIC_PREFIXES.some((prefix) => message.route.topicId.startsWith(prefix)) &&
        isRallarServerWsCarriedTopic(declarations, message) &&
        declarations.defaultFanout === 'live-only' &&
        !declarations.proxyRoutes.some((route) => matchesRallarServerWsSelector(route.from, message));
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
