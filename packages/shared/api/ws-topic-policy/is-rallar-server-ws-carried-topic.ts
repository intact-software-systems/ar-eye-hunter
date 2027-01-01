import { RALLAR_USER_WS_TOPIC_PREFIXES } from '../rallar-validation.ts';
import { isRallarServerWsDeclaredGrantedTopic } from './is-rallar-server-ws-granted-topic.ts';
import type {
    RallarServerWsSelectableMessage,
    RallarServerWsTopicDeclarations
} from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * Whether the WS server carries the message's topic at all: a declaration meets it, or it is an implicit user topic. A
 * topic id that a declaration states granted is a declared topic, so a type its declarations do not name is unknown,
 * never implicit. An id granted by its name alone is an implicit topic like any other (D1515).
 */
export function isRallarServerWsCarriedTopic(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics'>,
    message: RallarServerWsSelectableMessage
): boolean {
    const topicId = message.route.topicId;
    return resolveRallarServerWsTopicDeclaration(declarations.topics, message) !== undefined ||
        declarations.allowImplicitUserTopics && !isRallarServerWsDeclaredGrantedTopic(declarations.topics, topicId) &&
            RALLAR_USER_WS_TOPIC_PREFIXES.some((prefix) => topicId.startsWith(prefix));
}
