import { isNamedGrantedRallarWsTopicId } from './is-named-granted-rallar-ws-topic-id.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

type TopicParticipation = Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'participation'>;

/** Whether the topic is granted: by its name, which needs no declaration (D1515), or by a declaration. */
export function isRallarServerWsGrantedTopic(topics: readonly TopicParticipation[], topicId: string): boolean {
    return isNamedGrantedRallarWsTopicId(topicId) || isRallarServerWsDeclaredGrantedTopic(topics, topicId);
}

/** A topic id has one participation, so any granted declaration makes every type id on it granted. */
export function isRallarServerWsDeclaredGrantedTopic(
    topics: readonly TopicParticipation[],
    topicId: string
): boolean {
    return topics.some((topic) => topic.topicId === topicId && topic.participation === 'granted');
}
