import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import { findUnsupportedDirectDeliverySetting } from './find-unsupported-direct-delivery-setting.ts';
import { isRallarServerWsCarriedTopic } from './is-rallar-server-ws-carried-topic.ts';
import { matchesRallarServerWsSelector } from './matches-rallar-server-ws-selector.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/** An application makes up a topic under one of these, and so lets fast messages pass on it (D1522). */
const FAST_WS_TOPIC_PREFIXES = ['room.fast.', 'app.fast.'] as const;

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
    const setting = findUnsupportedDirectDeliverySetting(message, 'none');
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
