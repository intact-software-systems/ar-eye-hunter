import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import { findUnsupportedDirectDeliverySetting } from './find-unsupported-direct-delivery-setting.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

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
    const setting = findUnsupportedDirectDeliverySetting(message, 'none');
    return setting === undefined ? undefined : `A fast message does not support ${setting}.`;
}
