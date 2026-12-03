import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { RALLAR_USER_WS_TOPIC_PREFIXES } from '../rallar-validation.ts';
import { isRallarServerWsGrantedTopic } from './is-rallar-server-ws-granted-topic.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * Whether the WS server carries the message's topic at all: a declaration meets it, or it is an implicit user topic. A
 * granted topic id is always a declared topic, so a type its declarations do not name is unknown, never implicit.
 */
export function isRallarServerWsCarriedTopic(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics'>,
    message: ALMessage
): boolean {
    const topicId = message.route.topicId;
    return resolveRallarServerWsTopicDeclaration(declarations.topics, message) !== undefined ||
        declarations.allowImplicitUserTopics && !isRallarServerWsGrantedTopic(declarations.topics, topicId) &&
            RALLAR_USER_WS_TOPIC_PREFIXES.some((prefix) => topicId.startsWith(prefix));
}
