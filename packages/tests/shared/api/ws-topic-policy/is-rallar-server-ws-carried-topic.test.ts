import { describe, expect, it } from 'vitest';

import { isRallarServerWsCarriedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-carried-topic.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { createWorldSend, NO_DECLARATIONS } from './ws-topic-policy-messages.ts';

const DECLARATIONS: RallarServerWsTopicDeclarations = {
    ...NO_DECLARATIONS,
    topics: [
        { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted' },
        { topicId: 'custom.declared', participation: 'members' }
    ]
};

describe('isRallarServerWsCarriedTopic', () => {
    it('carries a declared topic and type, whatever its prefix', () => {
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('room.feed', 'feed.v1'))).toBe(true);
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('custom.declared', 'any.v1'))).toBe(true);
    });

    it('does not carry a granted topic id with a type its declarations do not name', () => {
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('room.feed', 'other.v1'))).toBe(false);
    });

    it('carries an undeclared topic with a user prefix while implicit user topics are on', () => {
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('app.pose', 'pose.v1'))).toBe(true);
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('room.chat', 'chat.v1'))).toBe(true);
    });

    it('carries an undeclared id under room.granted. with any type, only while implicit user topics are on', () => {
        const message = createWorldSend('room.granted.stage.show', 'show.v1');

        expect(isRallarServerWsCarriedTopic(DECLARATIONS, message)).toBe(true);
        expect(isRallarServerWsCarriedTopic({ ...DECLARATIONS, allowImplicitUserTopics: false }, message)).toBe(false);
    });

    it('carries only the declared types of an id under room.granted. that a declaration names by type', () => {
        const declarations: RallarServerWsTopicDeclarations = {
            ...NO_DECLARATIONS,
            topics: [{ topicId: 'room.granted.scores', typeId: 'score.v1', participation: 'granted' }]
        };

        expect(isRallarServerWsCarriedTopic(declarations, createWorldSend('room.granted.scores', 'score.v1'))).toBe(true);
        expect(isRallarServerWsCarriedTopic(declarations, createWorldSend('room.granted.scores', 'other.v1'))).toBe(false);
    });

    it('does not carry an undeclared topic without a user prefix, nor a peer-only route id', () => {
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('relic-hunters.authority', 'a.v1')))
            .toBe(false);
        expect(isRallarServerWsCarriedTopic(DECLARATIONS, createWorldSend('rallar.room.authority', 'a.v1')))
            .toBe(false);
    });

    it('does not carry an undeclared topic while implicit user topics are off', () => {
        const declarations = { ...DECLARATIONS, allowImplicitUserTopics: false };

        expect(isRallarServerWsCarriedTopic(declarations, createWorldSend('app.pose', 'pose.v1'))).toBe(false);
        expect(isRallarServerWsCarriedTopic(declarations, createWorldSend('room.feed', 'feed.v1'))).toBe(true);
    });
});
