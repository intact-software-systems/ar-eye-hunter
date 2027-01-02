import { describe, expect, it } from 'vitest';

import { decodeScene, type Scene } from '../../../apps/rallar-stage/src/show/scene.ts';

const line = { kind: 'line', line: 'Welcome!' } as const;
const poll = { kind: 'poll', pollId: 2, question: 'Farthest north?', choices: ['Oslo', 'Helsinki'], receivedIds: ['a'] };
const result = {
    kind: 'result',
    pollId: 2,
    question: 'Farthest north?',
    choices: ['Oslo', 'Helsinki'],
    totals: [1, 2],
    rightChoice: 1,
    receivedIds: ['a', 'b', 'c']
} as const;
const questions = {
    kind: 'questions',
    shown: { text: 'Why?', askedBy: 'Maja' },
    waitingIds: ['a'],
    doneIds: ['b']
} as const;

const guest = { kind: 'guest', turnId: 2, principalId: 'maja', name: 'Maja', line: { order: 1, text: 'Hello!' } } as const;

describe('what the screens show', () => {
    it.each([
        line,
        poll as Scene,
        result,
        { ...result, rightChoice: null },
        questions,
        { ...questions, shown: null },
        guest,
        { ...guest, line: null }
    ])('reads back a scene of the kind $kind', (scene) => {
        expect(decodeScene(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
    });

    it.each([
        ['text', 'Welcome!'],
        ['an unknown kind', { kind: 'film', line: '' }],
        ['a guest on stage without a turn', { ...guest, turnId: undefined }],
        ['a guest on stage without a line that is known', { kind: 'guest', turnId: 2, principalId: 'maja', name: 'Maja' }],
        ['a line that is too long', { ...line, line: 'x'.repeat(161) }],
        ['an open vote that gives the right answer away', { ...poll, rightChoice: 1 }],
        ['an open vote that gives the votes away', { ...poll, totals: [1, 0] }],
        ['a vote with one answer', { ...poll, choices: ['Oslo'] }],
        ['a vote with five answers', { ...poll, choices: ['a', 'b', 'c', 'd', 'e'] }],
        ['an answer that is too long', { ...poll, choices: ['Oslo', 'x'.repeat(41)] }],
        ['a vote with a question that is too long', { ...poll, question: 'x'.repeat(121) }],
        ['a result without a total for each answer', { ...result, totals: [1] }],
        ['a guest question that is too long', { ...questions, shown: { text: 'x'.repeat(121), askedBy: 'Maja' } }],
        ['a guest question without a name', { ...questions, shown: { text: 'Why?' } }],
        ['questions without the ones the host has', { kind: 'questions', shown: null, doneIds: [] }]
    ])('refuses %s', (_, scene) => {
        expect(decodeScene(scene)).toBeUndefined();
    });
});
