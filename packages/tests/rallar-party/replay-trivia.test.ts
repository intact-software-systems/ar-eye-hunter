import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { triviaRoom } from '../../../apps/rallar-party/public-description.ts';
import { computeTriviaRanks, replayTrivia } from '../../../apps/rallar-party/src/trivia/replay-trivia.ts';
import { triviaPack } from '../../../apps/rallar-party/src/trivia/trivia-pack.ts';
import { openedAtEpochMs, TriviaList } from './trivia-list.ts';

/** Every seat answers right away, and seat one goes on a second later. */
function playQuestions(quiz: TriviaList, answers: readonly string[]): void {
    answers.forEach((letters, index) => {
        quiz.answer(index + 1, index * 2_000 + 500, letters);
        quiz.next(1, index * 2_000 + 2_000, index + 1);
    });
}

describe('a question', () => {
    it('opens with the list and is closed once every seat answered', () => {
        const quiz = new TriviaList(2);
        expect(quiz.replay()).toMatchObject({
            question: {
                position: 1,
                opens: openedAtEpochMs,
                closes: openedAtEpochMs + 20_000,
                endsFrom: openedAtEpochMs + 24_000,
                answers: [null, null],
                isClosed: false
            },
            isOver: false
        });
        quiz.answer(1, 100, 'B');
        expect(quiz.replay().question).toMatchObject({ answers: ['B', null], isClosed: false });
        quiz.add(2, 200, { kind: 'answer', question: 1, letter: 'A' });
        expect(quiz.replay().question).toMatchObject({ answers: ['B', 'A'], isClosed: true });
    });

    it('counts the first answer of a seat, until 24 seconds after the question opened', () => {
        const quiz = new TriviaList(3);
        quiz.answer(1, 100, 'A');
        quiz.answer(1, 200, 'B');
        quiz.add(2, 23_999, { kind: 'answer', question: 1, letter: 'B' });
        quiz.add(3, 24_000, { kind: 'answer', question: 1, letter: 'B' });
        expect(quiz.replay().question.answers).toEqual(['A', 'B', null]);
    });

    it('is closed from the first move at its end on, and an answer after that move does not count', () => {
        const quiz = new TriviaList(3);
        quiz.answer(1, 100, 'B');
        quiz.add(2, 23_999, null);
        expect(quiz.replay().question.isClosed).toBe(false);
        quiz.add(2, 24_000, { kind: 'answer', question: 1, letter: 'B' });
        expect(quiz.replay().question).toMatchObject({ answers: ['B', null, null], isClosed: true });
        // Another server process can stamp an earlier time.
        quiz.add(3, 23_999, { kind: 'answer', question: 1, letter: 'B' });
        expect(quiz.replay().question).toMatchObject({ answers: ['B', null, null], isClosed: true });
        quiz.next(1, 24_100, 1);
        expect(quiz.replay().question).toMatchObject({ position: 2, isClosed: false });
    });

    it('is followed by the next one only once it is closed, and the next one opens at that move', () => {
        const quiz = new TriviaList(2);
        quiz.answer(1, 100, 'B');
        quiz.next(1, 23_999, 1);
        expect(quiz.replay().question.position).toBe(1);
        quiz.next(2, 24_000, 1);
        expect(quiz.replay().question).toMatchObject({ position: 2, opens: openedAtEpochMs + 24_000, answers: [null, null] });
        quiz.answer(2, 24_100, 'CC');
        quiz.next(1, 24_200, 2);
        expect(quiz.replay().question).toMatchObject({ position: 3, opens: openedAtEpochMs + 24_200 });
    });

    it('goes on once when two players ask for the next one together', () => {
        const quiz = new TriviaList(2);
        quiz.answer(1, 100, 'BB');
        quiz.next(1, 200, 1);
        quiz.next(2, 210, 1);
        expect(quiz.replay().question).toMatchObject({ position: 2, opens: openedAtEpochMs + 200 });
    });

    it('skips a move of another question, of no seat and of no known shape', () => {
        const quiz = new TriviaList(2);
        const before = quiz.replay();
        quiz.answer(2, 100, 'BB');
        quiz.add(3, 100, { kind: 'answer', question: 1, letter: 'B' });
        const unknownMoves: readonly ApiJsonValue[] = [
            null,
            'B',
            [],
            {},
            { kind: 'answer', question: 1 },
            { kind: 'answer', question: 1, letter: 'E' },
            { kind: 'answer', question: '1', letter: 'B' },
            { kind: 'answer', question: 1, letter: 'B', points: 5 },
            { kind: 'skip', question: 1 },
            { kind: 'next', question: 1, letter: 'B' }
        ];
        unknownMoves.forEach((value) => quiz.add(1, 24_000, value));
        // Only their time counts: it says that the question ended.
        expect(quiz.replay()).toEqual({ ...before, question: { ...before.question, isClosed: true } });
    });
});

describe('the result', () => {
    it('gives a point for each right answer, and seats with the same points share a rank', () => {
        const quiz = new TriviaList(6);
        playQuestions(quiz, ['BBBBAA', 'CCCCAA', 'BBBBAA', 'DDDAAA']);
        expect(quiz.ranks()).toBeNull();
        quiz.answer(5, 9_000, 'BAABAB');
        expect(quiz.replay().standings).toEqual([
            { seat: 2, alias: 'Comet', points: 5, rank: 1 },
            { seat: 3, alias: 'Nova', points: 5, rank: 1 },
            { seat: 1, alias: 'Atlas', points: 4, rank: 3 },
            { seat: 4, alias: 'Orbit', points: 3, rank: 4 },
            { seat: 5, alias: 'Solis', points: 1, rank: 5 },
            { seat: 6, alias: 'Vega', points: 0, rank: 6 }
        ]);
        expect(quiz.replay().isOver).toBe(true);
        expect(quiz.ranks()).toEqual([3, 1, 1, 4, 5, 6]);
    });

    it('does not wait for a player who stays away, and a missing answer gives no point', () => {
        const quiz = new TriviaList(2);
        let opens = 0;
        for (const question of [1, 2, 3, 4, 5]) {
            quiz.answer(question, opens + 100, 'A');
            expect(quiz.ranks()).toBeNull();
            opens += 24_000;
            quiz.next(1, opens, question);
        }
        expect(quiz.replay()).toMatchObject({ isOver: true, question: { position: 5, isClosed: true } });
        expect(quiz.ranks()).toEqual([1, 2]);
    });

    it('stays what it was, whatever is added later', () => {
        const quiz = new TriviaList(2);
        playQuestions(quiz, ['BA', 'CA', 'BA', 'DB']);
        quiz.answer(5, 9_000, 'AB');
        const result = quiz.replay();
        const ranks = quiz.ranks();
        quiz.answer(5, 9_100, 'BA');
        quiz.next(2, 60_000, 5);
        quiz.next(2, 60_000, 6);
        expect(quiz.replay()).toEqual(result);
        expect(quiz.ranks()).toEqual(ranks);
    });

    it('comes from the list alone, so a page that reads it in parts sees what every other page sees', () => {
        const quiz = new TriviaList(2);
        playQuestions(quiz, ['B.', 'CA', 'BA', 'DB']);
        const seen = quiz.moves.map((_, index) => replayTrivia(quiz.moves.slice(0, index + 1), quiz.list));
        expect(seen.at(-1)).toEqual(quiz.replay());
        const positions = seen.map(({ question }) => question.position);
        expect(positions).toEqual(positions.toSorted((left, right) => left - right));
        expect(quiz.moves.map((_, index) => computeTriviaRanks(quiz.moves.slice(0, index), quiz.list))).toEqual(quiz.moves.map(() => null));
    });
});

it('names the questions with the version of the rules, so a changed pack needs a new version', () => {
    const pack = createHash('sha256').update(JSON.stringify(triviaPack)).digest('hex').slice(0, 16);
    expect([triviaRoom.rulesId, pack]).toEqual(['trivia.v2', 'afb634f488aa46f6']);
});
