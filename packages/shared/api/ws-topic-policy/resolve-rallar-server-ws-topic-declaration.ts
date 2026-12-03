import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { matchesRallarServerWsSelector } from './matches-rallar-server-ws-selector.ts';
import type { RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** The first declaration the message's topic id and type id meet; a declaration with no type id meets every type. */
export function resolveRallarServerWsTopicDeclaration<
    T extends Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'typeId'>,
>(topics: readonly T[], message: ALMessage): T | undefined {
    return topics.find((topic) => matchesRallarServerWsSelector(topic, message));
}
