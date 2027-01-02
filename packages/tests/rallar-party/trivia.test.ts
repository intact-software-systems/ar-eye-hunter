import { expect, it } from 'vitest';

import { computeTriviaStandings } from '../../../apps/rallar-party/src/trivia/compute-trivia-standings.ts';
import { triviaPack } from '../../../apps/rallar-party/src/trivia/trivia-pack.ts';

it('pairs five distinct questions with four choices, one factual answer and an explanation each', () => {
    expect(triviaPack.map(({ question, reveal }) => question.choices[reveal.correct])).toEqual([
        'Octopus',
        'Mercury',
        'Triangle',
        'Nairobi',
        'Twelve'
    ]);
    expect(new Set(triviaPack.map(({ question }) => question.prompt)).size).toBe(5);
    for (const { question, reveal } of triviaPack) {
        expect(new Set(Object.values(question.choices).map((choice) => choice.trim()).filter(Boolean)).size).toBe(4);
        expect(reveal.explanation.trim()).not.toBe('');
        expect(Object.keys(question).sort()).toEqual(['choices', 'prompt']);
    }
});

it('awards one point per correct answer, zero for wrong or absent answers and equal ranks for a tie', () => {
    const standings = computeTriviaStandings(triviaPack, [
        { seat: 1, alias: 'Wren', answers: {} },
        { seat: 2, alias: 'Bear', answers: { 0: 'A', 1: 'C', 2: 'B', 3: 'D', 4: 'A' } },
        { seat: 3, alias: 'Fox', answers: { 0: 'B', 1: 'C', 2: 'B', 3: 'D' } },
        { seat: 4, alias: 'Lark', answers: { 0: 'B', 1: 'C', 2: 'B', 3: 'D', 4: 'A' } },
        { seat: 5, alias: 'Yak', answers: { 1: 'A', 4: 'A' } },
        { seat: 6, alias: 'Owl', answers: { 0: 'A' } }
    ]);

    expect(standings).toEqual([
        { rank: 1, seat: 4, alias: 'Lark', points: 5 },
        { rank: 2, seat: 2, alias: 'Bear', points: 4 },
        { rank: 2, seat: 3, alias: 'Fox', points: 4 },
        { rank: 4, seat: 5, alias: 'Yak', points: 1 },
        { rank: 5, seat: 6, alias: 'Owl', points: 0 },
        { rank: 5, seat: 1, alias: 'Wren', points: 0 }
    ]);
});
