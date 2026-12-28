import type {
    RallarServerWsFanout,
    RallarServerWsTopicDeclarations
} from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicFanout } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-fanout.ts';

import type { RallarServerWsPayload, RallarServerWsTopicDefinition } from './rallar-server-ws-router-contracts.ts';

export interface RallarServerWsFastTopicSurroundings {
    readonly defaultFanout: RallarServerWsFanout;
    readonly deliversFast: boolean;
    readonly proxyRoutes: readonly RallarServerWsTopicDeclarations.ProxyRoute[];
}

/**
 * Throws for a topic that allows fast messages and is not made for them (D1251): the server writes a fast message to its
 * recipients at once, so no `validate`, `authorize` or proxy rule may have to run first, and nothing may store it. A
 * listener is no obstacle: it runs after the write.
 */
export function assertRallarServerWsFastTopic<T extends RallarServerWsPayload>(
    definition: RallarServerWsTopicDefinition<T>,
    surroundings: RallarServerWsFastTopicSurroundings
): void {
    const obstacle = definition.allowsFast === true ? findObstacle(definition, surroundings) : undefined;
    if (obstacle !== undefined) {
        throw new Error(
            `Rallar WS topic ${definition.topicId}/${definition.typeId ?? '*'} cannot allow fast messages: ${obstacle}`
        );
    }
}

/** Whether some message can meet both the topic and the proxy rule. */
export function meetsRallarServerWsProxyRoute(
    topic: Pick<RallarServerWsTopicDeclarations.Topic, 'topicId' | 'typeId'>,
    { from }: Pick<RallarServerWsTopicDeclarations.ProxyRoute, 'from'>
): boolean {
    return (from.topicId === undefined || from.topicId === topic.topicId) &&
        (from.typeId === undefined || topic.typeId === undefined || from.typeId === topic.typeId);
}

function findObstacle<T extends RallarServerWsPayload>(
    definition: RallarServerWsTopicDefinition<T>,
    { defaultFanout, deliversFast, proxyRoutes }: RallarServerWsFastTopicSurroundings
): string | undefined {
    if (!deliversFast) {
        return 'the router has no fast delivery.';
    }
    if (definition.participation !== 'members' || definition.scope !== 'room') {
        return `it must be a room topic with participation 'members'.`;
    }
    if (resolveRallarServerWsTopicFanout(definition, defaultFanout) !== 'live-only') {
        return `its fanout must be 'live-only'.`;
    }
    if (definition.validate !== undefined || definition.authorize !== undefined) {
        return 'its validate or authorize handler would have to run first.';
    }
    return proxyRoutes.some((route) => meetsRallarServerWsProxyRoute(definition, route))
        ? 'a proxy rule meets it.'
        : undefined;
}
