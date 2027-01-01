import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

const GRANTED_WS_TOPIC_PREFIX = 'room.granted.';

/** Whether the topic id alone makes the topic granted, whatever a server declares (D1515). */
export function isNamedGrantedRallarWsTopicId(topicId: string): boolean {
    return topicId.startsWith(GRANTED_WS_TOPIC_PREFIX);
}

/**
 * Whether the topic is granted: by its name, or by a declaration. A topic id has one participation, so any granted
 * declaration makes every type id on it granted.
 */
export function isRallarServerWsGrantedTopic(
    topics: readonly Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'participation'>[],
    topicId: string
): boolean {
    return isNamedGrantedRallarWsTopicId(topicId) ||
        topics.some((topic) => topic.topicId === topicId && topic.participation === 'granted');
}
