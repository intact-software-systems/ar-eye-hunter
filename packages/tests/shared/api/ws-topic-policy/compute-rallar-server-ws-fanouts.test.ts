import { describe, expect, it } from 'vitest';

import { computeRallarServerWsFanouts } from '@shared/api/ws-topic-policy/compute-rallar-server-ws-fanouts.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { createWorldSend, NO_DECLARATIONS, SERVER_PEER_ID, toUnicast } from './ws-topic-policy-messages.ts';

const DECLARATIONS: RallarServerWsTopicDeclarations = {
    ...NO_DECLARATIONS,
    topics: [
        { topicId: 'app.stored', participation: 'members', fanout: 'outbox' },
        { topicId: 'app.default', participation: 'members' }
    ]
};

describe('computeRallarServerWsFanouts', () => {
    it('publishes on the declared topic\'s fanout, else on the default, and an implicit topic on the default', () => {
        expect(computeRallarServerWsFanouts(DECLARATIONS, createWorldSend('app.stored', 'a.v1'), SERVER_PEER_ID))
            .toEqual(['outbox']);
        expect(computeRallarServerWsFanouts(DECLARATIONS, createWorldSend('app.default', 'a.v1'), SERVER_PEER_ID))
            .toEqual(['live-only']);
        expect(
            computeRallarServerWsFanouts(
                { ...DECLARATIONS, defaultFanout: 'none' },
                createWorldSend('app.implicit', 'a.v1'),
                SERVER_PEER_ID
            )
        ).toEqual(['none']);
    });

    it('adds each matching proxy route\'s own fanout, or the topic\'s, before the topic\'s own', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [
                { from: { topicId: 'app.default' }, fanout: 'outbox' },
                { from: { topicId: 'app.default' } },
                { from: { topicId: 'app.other' }, fanout: 'none' }
            ]
        } satisfies RallarServerWsTopicDeclarations;

        expect(computeRallarServerWsFanouts(declarations, createWorldSend('app.default', 'a.v1'), SERVER_PEER_ID))
            .toEqual(['outbox', 'live-only', 'live-only']);
    });

    it('matches a proxy route by type id alone on any topic', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [{ from: { typeId: 'move.v1' }, fanout: 'outbox' }]
        } satisfies RallarServerWsTopicDeclarations;

        expect(computeRallarServerWsFanouts(declarations, createWorldSend('app.default', 'move.v1'), SERVER_PEER_ID))
            .toEqual(['outbox', 'live-only']);
        expect(computeRallarServerWsFanouts(declarations, createWorldSend('app.default', 'look.v1'), SERVER_PEER_ID))
            .toEqual(['live-only']);
    });

    it('leaves out the topic\'s own fanout when a matching proxy route suppresses it', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [
                { from: { topicId: 'app.stored' }, fanout: 'live-only', suppressDefaultFanout: true },
                { from: { topicId: 'app.stored' }, suppressDefaultFanout: false }
            ]
        } satisfies RallarServerWsTopicDeclarations;

        expect(computeRallarServerWsFanouts(declarations, createWorldSend('app.stored', 'a.v1'), SERVER_PEER_ID))
            .toEqual(['live-only', 'outbox']);
    });

    it('publishes no topic fanout for a unicast addressed to the server, and keeps the proxy routes\' fanouts', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [{ from: { topicId: 'app.stored' }, fanout: 'live-only' }]
        } satisfies RallarServerWsTopicDeclarations;
        const toServer = toUnicast(createWorldSend('app.stored', 'a.v1'), SERVER_PEER_ID);
        const toPeer = toUnicast(createWorldSend('app.stored', 'a.v1'), 'peer-2');

        expect(computeRallarServerWsFanouts(declarations, toServer, SERVER_PEER_ID)).toEqual(['live-only']);
        expect(computeRallarServerWsFanouts(DECLARATIONS, toServer, SERVER_PEER_ID)).toEqual([]);
        expect(computeRallarServerWsFanouts(declarations, toPeer, SERVER_PEER_ID)).toEqual(['live-only', 'outbox']);
    });
});
