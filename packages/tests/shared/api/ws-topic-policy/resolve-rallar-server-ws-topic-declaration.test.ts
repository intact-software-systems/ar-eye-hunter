import { describe, expect, it } from 'vitest';

import { resolveRallarServerWsTopicDeclaration } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-declaration.ts';

import { createWorldSend } from './ws-topic-policy-messages.ts';

const TYPED = { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted' } as const;
const TYPELESS = { topicId: 'app.chat', participation: 'members' } as const;

describe('resolveRallarServerWsTopicDeclaration', () => {
    it('meets a type-specific declaration only with its type id', () => {
        expect(resolveRallarServerWsTopicDeclaration([TYPED, TYPELESS], createWorldSend('room.feed', 'feed.v1')))
            .toBe(TYPED);
        expect(resolveRallarServerWsTopicDeclaration([TYPED, TYPELESS], createWorldSend('room.feed', 'other.v1')))
            .toBeUndefined();
    });

    it('meets a type-less declaration with every type id on its topic, and no other topic', () => {
        expect(resolveRallarServerWsTopicDeclaration([TYPED, TYPELESS], createWorldSend('app.chat', 'any.v1')))
            .toBe(TYPELESS);
        expect(resolveRallarServerWsTopicDeclaration([TYPED, TYPELESS], createWorldSend('app.other', 'feed.v1')))
            .toBeUndefined();
    });

    it('meets the first declaration in order when two meet', () => {
        const typeless = { topicId: 'room.feed', participation: 'granted' } as const;

        expect(resolveRallarServerWsTopicDeclaration([typeless, TYPED], createWorldSend('room.feed', 'feed.v1')))
            .toBe(typeless);
    });
});
