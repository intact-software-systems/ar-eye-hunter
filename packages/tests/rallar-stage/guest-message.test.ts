import { describe, expect, it } from 'vitest';

import {
    decodeGuestMessage,
    resolveReceipt,
    type Question,
    type Vote
} from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import type { PollScene, QuestionsScene } from '../../../apps/rallar-stage/src/show/scene.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const vote: Vote = { kind: 'vote', id: ID, order: 7, pollId: 2, choice: 1 };
const question: Question = { kind: 'question', id: ID, order: 8, text: 'Why?' };

describe('a message from a guest', () => {
    it.each([vote, question])('reads back a $kind', (message) => {
        expect(decodeGuestMessage(JSON.parse(JSON.stringify(message)))).toEqual(message);
    });

    it.each([
        ['text', 'Helsinki'],
        ['an unknown kind', { ...vote, kind: 'cheer' }],
        ['a vote that names its sender', { ...vote, principalId: 'someone' }],
        ['an id of another length', { ...vote, id: 'x' }],
        ['a choice below the first', { ...vote, choice: -1 }],
        ['half a choice', { ...vote, choice: 0.5 }],
        ['a vote without an order', { ...vote, order: null }],
        ['an empty question', { ...question, text: '  ' }],
        ['a question that is too long', { ...question, text: 'x'.repeat(121) }]
    ])('refuses %s', (_, payload) => {
        expect(decodeGuestMessage(payload)).toBeUndefined();
    });
});

describe('what the show says about a message of this phone', () => {
    const poll: PollScene = { kind: 'poll', pollId: 2, question: 'Yes?', choices: ['Yes', 'No'], receivedIds: [] };
    const questions: QuestionsScene = { kind: 'questions', shown: null, waitingIds: [], doneIds: [] };

    it('misses a vote until the host has it', () => {
        expect(resolveReceipt(vote, poll)).toBe('missing');
        expect(resolveReceipt(vote, { ...poll, receivedIds: ['other'] })).toBe('missing');
        expect(resolveReceipt(vote, { ...poll, receivedIds: ['other', ID] })).toBe('has');
    });

    it('calls a vote late when the result has come without it', () => {
        const result = { ...poll, kind: 'result', totals: [0, 1], rightChoice: null } as const;
        expect(resolveReceipt(vote, { ...result, receivedIds: [ID] })).toBe('has');
        expect(resolveReceipt(vote, { ...result, receivedIds: ['other'] })).toBe('late');
        expect(resolveReceipt(vote, { ...result, pollId: 9 })).toBeUndefined();
    });

    it('misses a question until the host has it, and tells when the host is done with it', () => {
        expect(resolveReceipt(question, questions)).toBe('missing');
        expect(resolveReceipt(question, { ...questions, waitingIds: [ID] })).toBe('has');
        expect(resolveReceipt(question, { ...questions, doneIds: [ID] })).toBe('done');
    });

    it('says nothing when the show does not ask for the message', () => {
        expect(resolveReceipt(vote, { ...poll, pollId: 9 })).toBeUndefined();
        expect(resolveReceipt(vote, questions)).toBeUndefined();
        expect(resolveReceipt(question, poll)).toBeUndefined();
        expect(resolveReceipt(question, { kind: 'line', line: '' })).toBeUndefined();
    });
});
