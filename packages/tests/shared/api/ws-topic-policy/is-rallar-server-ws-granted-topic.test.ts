import { describe, expect, it } from 'vitest';

import { isRallarServerWsGrantedTopic } from '@shared/api/ws-topic-policy/is-rallar-server-ws-granted-topic.ts';

describe('isRallarServerWsGrantedTopic', () => {
    const topics = [
        { topicId: 'room.feed', typeId: 'feed.v1', participation: 'granted' },
        { topicId: 'room.chat', participation: 'members' },
        { topicId: 'rallar.room.authority', participation: 'server' }
    ] as const;

    it('is true for a topic id any declaration states granted, whatever its type ids', () => {
        expect(isRallarServerWsGrantedTopic(topics, 'room.feed')).toBe(true);
    });

    it('is false for a members topic, a server topic and an undeclared topic', () => {
        expect(isRallarServerWsGrantedTopic(topics, 'room.chat')).toBe(false);
        expect(isRallarServerWsGrantedTopic(topics, 'rallar.room.authority')).toBe(false);
        expect(isRallarServerWsGrantedTopic(topics, 'room.other')).toBe(false);
    });

    it('is true for an id under room.granted. that no declaration names', () => {
        expect(isRallarServerWsGrantedTopic([], 'room.granted.stage.show')).toBe(true);
        expect(isRallarServerWsGrantedTopic(topics, 'room.granted.stage.show')).toBe(true);
    });

    it('is false for an undeclared id that only resembles the granted name', () => {
        for (const topicId of ['room.granted', 'room.granted-feed', 'app.granted.feed', 'app.room.granted.feed']) {
            expect(isRallarServerWsGrantedTopic([], topicId)).toBe(false);
        }
    });
});
