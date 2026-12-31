import { expect, it } from 'vitest';

import { computeTriviaStandings } from '../../../apps/rallar-party/server/compute-trivia-standings.ts';
import { pilotPack } from '../../../apps/rallar-party/server/pilot-pack.ts';

it('pairs five distinct questions with four choices, one factual answer and an explanation each', () => {
    expect(pilotPack.questions.map(({ question, reveal }) => question.choices[reveal.correct])).toEqual([
        'Octopus',
        'Mercury',
        'Triangle',
        'Nairobi',
        'Twelve'
    ]);
    expect(new Set(pilotPack.questions.map(({ question }) => question.prompt)).size).toBe(5);
    for (const { question, reveal } of pilotPack.questions) {
        expect(new Set(Object.values(question.choices).map((choice) => choice.trim()).filter(Boolean)).size).toBe(4);
        expect(reveal.explanation.trim()).not.toBe('');
        expect(Object.keys(question).sort()).toEqual(['choices', 'prompt']);
    }
});

it('awards one point per correct answer, zero for wrong or absent answers and equal ranks for a tie', () => {
    const standings = computeTriviaStandings(pilotPack.questions, [
        { alias: 'Wren', answers: {} },
        { alias: 'Bear', answers: { 0: 'A', 1: 'C', 2: 'B', 3: 'D', 4: 'A' } },
        { alias: 'Fox', answers: { 0: 'B', 1: 'C', 2: 'B', 3: 'D' } },
        { alias: 'Lark', answers: { 0: 'B', 1: 'C', 2: 'B', 3: 'D', 4: 'A' } },
        { alias: 'Yak', answers: { 1: 'A', 4: 'A' } },
        { alias: 'Owl', answers: { 0: 'A' } }
    ]);

    expect(standings.standings).toEqual([
        { rank: 1, alias: 'Lark', points: 5 },
        { rank: 2, alias: 'Bear', points: 4 },
        { rank: 2, alias: 'Fox', points: 4 },
        { rank: 4, alias: 'Yak', points: 1 },
        { rank: 5, alias: 'Owl', points: 0 },
        { rank: 5, alias: 'Wren', points: 0 }
    ]);
});
