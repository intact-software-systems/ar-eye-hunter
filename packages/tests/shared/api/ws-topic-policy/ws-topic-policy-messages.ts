import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

export const SERVER_PEER_ID = 'server-1';

export const NO_DECLARATIONS: RallarServerWsTopicDeclarations = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [],
    proxyRoutes: []
};

/** An at-least-once world broadcast on the topic and type. */
export function createWorldSend(topicId: string, typeId: string): ALMessage {
    return {
        ...newALBroadcastMessage({
            createdAtEpochMs: 1_000,
            senderId: 'origin',
            route: newALRoute(topicId, 'world', 'resource-1'),
            scope: 'world',
            typeId,
            resource: {}
        }),
        delivery: { reliability: 'at-least-once', ack: 'none' }
    };
}

/** The wire signature of a live channel's send: best-effort, volatile and latest-wins. */
export function createLivePublication(topicId: string, typeId: string): ALMessage {
    return {
        ...createWorldSend(topicId, typeId),
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } }
    };
}

export function toUnicast(message: ALMessage, toPeerId: string): ALMessage {
    return { ...message, targets: { mode: 'unicast', toPeerId } };
}
