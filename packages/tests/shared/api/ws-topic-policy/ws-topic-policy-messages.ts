import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

export const SERVER_PEER_ID = 'server-1';

/** The router's defaults with no topic or proxy route: the smallest valid advertised policy. */
export const NO_DECLARATIONS: RallarServerWsTopicPolicy = {
    defaultFanout: 'live-only',
    allowImplicitUserTopics: true,
    topics: [],
    proxyRoutes: [],
    maxPayloadBytes: 65_536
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
