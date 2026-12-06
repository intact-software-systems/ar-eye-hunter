import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** A topic id has one participation, so any granted declaration makes every type id on it granted. */
export function isRallarServerWsGrantedTopic(
    topics: readonly Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'participation'>[],
    topicId: string
): boolean {
    return topics.some((topic) => topic.topicId === topicId && topic.participation === 'granted');
}
