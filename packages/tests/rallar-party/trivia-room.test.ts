// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';

import type { TriviaMove } from '../../../apps/rallar-party/src/trivia/replay-trivia.ts';
import { PARTY_COURT, SimulatedCourt } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';
import { COURT_MATCH_ID } from '../shared/to-court-room-snapshot.ts';
import {
    createServerClock,
    createTriviaRoom,
    privateRules,
    startPageTimers,
    TriviaPage,
    wait,
    watcher
} from './trivia-page.ts';

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

const court = { rules: { ...privateRules, matchId: COURT_MATCH_ID } };
const octopus = 'Two octopus hearts pump blood to the gills.';
const rightLetters = ['B', 'C', 'B', 'D', 'A'] as const;
const rightChoices = ['Octopus', 'Mercury', 'Triangle', 'Nairobi', 'Twelve'];

let room: SimulatedCourt;
const pages: TriviaPage[] = [];

beforeEach(() => {
    startPageTimers();
    room = createTriviaRoom('ada', 'ben');
    Object.assign(page.rallar, createServerClock(() => room));
});

afterEach(() => {
    pages.splice(0).forEach((opened) => opened.close());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function open(name: string, options?: ConstructorParameters<typeof TriviaPage>[2]): TriviaPage {
    const opened = new TriviaPage(room, name, options);
    pages.push(opened);
    return opened;
}

/** The player closes the page for good. */
function leave(opened: TriviaPage): void {
    opened.close();
    pages.splice(pages.indexOf(opened), 1);
}

function play(name: string, move: TriviaMove): void {
    room.pages.get(name)!.match.play(move);
}

/** Ada's and Ben's pages with question one open. */
async function startQuiz(): Promise<readonly [TriviaPage, TriviaPage]> {
    const started = [open('ada'), open('ben')] as const;
    await wait(room, 500);
    started[0].press('Start game');
    await wait(room, 500);
    return started;
}

/** Ada answers every question right and Ben answers A, up to this question. */
async function answerBefore(question: number): Promise<void> {
    for (let asked = 1; asked < question; asked += 1) {
        play('ada', { kind: 'answer', question: asked, letter: rightLetters[asked - 1] });
        await wait(room, 200);
        play('ben', { kind: 'answer', question: asked, letter: 'A' });
        await wait(room, 200);
        play('ada', { kind: 'next', question: asked });
        await wait(room, 300);
    }
}

describe('the lobby', () => {
    it.each([1, 2, 6])('with %i players names them by seat, and starts with two or more', async (count) => {
        const players = ['ada', 'ben', 'cleo', 'dot', 'eli', 'fay'].slice(0, count);
        room = createTriviaRoom(...players);
        const opened = players.map((name) => open(name));
        await wait(room, 500);
        for (const lobby of opened) {
            expect(lobby.playerNames).toEqual(['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'].slice(0, count));
            expect(lobby.canPress('Start game')).toBe(count > 1);
            expect(lobby.text.includes('1 more player must join before the quiz can start.')).toBe(count === 1);
        }
        if (count > 1) {
            opened[count - 1].press('Start game');
            await wait(room, 500);
            opened.forEach((started, index) => {
                expect(started.text).toContain('Question 1 of 5');
                expect(started.container.querySelector('footer span')?.textContent)
                    .toBe(['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'][index]);
            });
        }
    });

    it('lets a watcher see who is there, but not start', async () => {
        const tv = open(watcher);
        open('ada');
        open('ben');
        await wait(room, 500);
        expect(tv.playerNames).toEqual(['Atlas', 'Comet']);
        expect(tv.has('Start game')).toBe(false);
    });

    it('asks a page with other rules to reload', async () => {
        const [ada] = await startQuiz();
        leave(ada);
        const old = open('ada', { rules: { rulesId: 'trivia.v1' } });
        await wait(room, 500);
        expect(old.text).toContain('This match started with another version of Trivia. Reloading the page may help.');
        expect(old.text).not.toContain('Question 1');
    });

    it('lets a page with other rules go on to the next quiz once all its players left', async () => {
        room = createTriviaRoom('ada', 'ben', 'cy');
        const started = await startQuiz();
        const fresh = open('cy', { rules: { rulesId: 'trivia.v1' } });
        await wait(room, 500);
        expect(fresh.has('Play again')).toBe(false);
        started.forEach(leave);
        await wait(room, 500);
        expect(fresh.canPress('Play again')).toBe(true);
    });
});

describe('a question', () => {
    it('shows the right answer only once every seat answered', async () => {
        const [ada, ben] = await startQuiz();
        expect(ada.text).toContain('Which aquarium resident');
        ada.answer('Octopus');
        await wait(room, 500);
        expect(ada.text).toContain('Answer received · B Octopus');
        expect(ada.canAnswer).toBe(false);
        for (const shown of [ada, ben]) {
            expect(shown.text).not.toMatch(/Correct answer|Standings|Two octopus hearts/);
        }
        ben.answer('Seahorse');
        await wait(room, 500);
        for (const shown of [ada, ben]) {
            expect(shown.text).toContain('Correct answer · B Octopus');
            expect(shown.text).toContain(octopus);
            expect([...shown.container.querySelectorAll('ol li')].map(({ textContent }) => textContent))
                .toEqual(['#1 Atlas1 pt', '#2 Comet0 pts']);
        }
        expect(ben.text).toContain('Your answer · A Seahorse');
    });

    it('takes answers for 20 seconds and waits 4 more for those on their way', async () => {
        const [ada] = await startQuiz();
        expect(ada.container.querySelector('header b')?.textContent).toMatch(/^(19|20)s$/);
        await wait(room, 20_000);
        expect(ada.text).toContain('Time up');
        expect(ada.canAnswer).toBe(false);
        play('ben', { kind: 'answer', question: 1, letter: 'B' });
        await wait(room, 3_000);
        expect(ada.text).not.toMatch(/Correct answer|Two octopus hearts/);
        expect(ada.has('Next question')).toBe(false);
        await wait(room, 1_000);
        expect(ada.text).toContain('Correct answer · B Octopus');
        expect(ada.text).toContain('No answer');
        expect(ada.text).toContain('Comet1 pt');
        expect(ada.canPress('Next question')).toBe(true);
    });

    it('counts an answer with one request when another move came first', async () => {
        const [ada, ben] = await startQuiz();
        ada.choose('Octopus');
        ben.answer('Octopus');
        ada.press('Confirm answer');
        await wait(room, 1_000);
        expect(room.sentBy('ada', 'append')).toHaveLength(1);
        expect(room.moves).toHaveLength(2);
        expect(ada.text).toContain('Your answer · B Octopus');
        expect(ada.text).not.toContain('did not count');
    });

    it('counts the answers of six players on slow connections who answer together near the end', async () => {
        const names = ['ada', 'ben', 'cleo', 'dot', 'eli', 'fay'];
        room = createTriviaRoom(...names);
        const others = names.slice(2).map((name) => open(name));
        const opened = [...await startQuiz(), ...others];
        names.forEach((name) => room.pages.get(name)!.delayMs = 900);
        await wait(room, 18_000);
        opened.forEach((shown) => shown.answer('Octopus'));
        await wait(room, 3_000);
        expect(room.moves.map(({ seat }) => seat).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
        for (const shown of opened) {
            expect(shown.text).toContain('Your answer · B Octopus');
            expect(shown.text).not.toContain('did not count');
        }
    });

    it('sends an answer once that came too late, also from a page whose clock is slow', async () => {
        Object.assign(page.rallar, createServerClock(() => room, 3_000));
        const [ada] = await startQuiz();
        await wait(room, 21_500);
        room.pages.get('ada')!.delayMs = 2_000;
        ada.answer('Octopus');
        await wait(room, 30_000);
        expect(room.moves).toHaveLength(1);
        expect(room.sentBy('ada', 'append')).toHaveLength(1);
        expect(ada.text).toContain('Correct answer · B Octopus');
        expect(ada.text).toContain('No answer');
    });

    it('keeps an answer given while the connection is lost, and sends it once the page is back', async () => {
        const [ada] = await startQuiz();
        ada.choose('Octopus');
        room.pages.get('ada')!.connection = 'unreachable';
        ada.press('Confirm answer');
        await wait(room, 300);
        expect(ada.text).toContain('Sending your answer');
        room.pages.get('ada')!.setSocketOpen(false);
        await wait(room, 5_000);
        expect(ada.ticked).toBe('B Octopus');
        room.pages.get('ada')!.connection = 'answers';
        room.pages.get('ada')!.setSocketOpen(true);
        await wait(room, 5_000);
        expect(ada.text).toContain('Answer received · B Octopus');
    });

    it('shows a player who reloads their own answer', async () => {
        const [ada] = await startQuiz();
        ada.answer('Clownfish');
        await wait(room, 500);
        leave(ada);
        const back = open('ada');
        await wait(room, 500);
        expect(back.text).toContain('Answer received · C Clownfish');
        expect(back.canAnswer).toBe(false);
    });

    it('goes on for everyone when any player asks for it, also when two do so together', async () => {
        const [ada, ben] = await startQuiz();
        ada.answer('Octopus');
        await wait(room, 300);
        ben.answer('Octopus');
        await wait(room, 500);
        ben.press('Next question');
        ada.press('Next question');
        await wait(room, 1_000);
        for (const shown of [ada, ben]) {
            expect(shown.text).toContain('Question 2 of 5');
            expect(shown.text).not.toContain('did not count');
            expect(shown.canAnswer).toBe(true);
            expect(shown.ticked).toBeUndefined();
        }
    });
});

describe('somebody without a seat', () => {
    it('follows a quiz on the watch page, without a vote', async () => {
        const [ada, ben] = await startQuiz();
        const tv = open(watcher);
        await wait(room, 500);
        expect(tv.container.querySelector('main')?.className).toBe('screen');
        expect(tv.text).toContain('Octopus');
        expect(tv.text).not.toContain('Correct answer');
        expect(tv.container.querySelector('input, button')).toBeNull();
        ada.answer('Octopus');
        await wait(room, 300);
        ben.answer('Octopus');
        await wait(room, 500);
        expect(tv.text).toContain('Correct answer · B Octopus');
        expect(tv.text).toContain('Standings');
        expect(tv.container.querySelector('input, button')).toBeNull();
    });

    it('waits for the next game when they join after the start', async () => {
        room = createTriviaRoom('ada', 'ben', 'cleo');
        await startQuiz();
        const late = open('cleo');
        await wait(room, 500);
        expect(late.text).toContain('Waiting for the next game');
        expect(late.text).not.toContain('Octopus');
        expect(late.has('Play again')).toBe(false);
    });

    it('reads in a court that the quiz started without them', async () => {
        room = new SimulatedCourt(PARTY_COURT);
        const ada = open('ada', court);
        open('ben', court);
        await wait(room, 500);
        expect(ada.text).toContain('Anyone here can start. Nobody can join after the quiz starts.');
        ada.press('Start game');
        await wait(room, 500);
        const late = open('cleo', court);
        await wait(room, 500);
        expect(late.text).toContain('This quiz started without you.');
    });

    it('reads that their seat ended, and no more than that', async () => {
        await startQuiz();
        const ended = open(watcher, { seatEnd: 'Your seat in this room has ended.' });
        await wait(room, 500);
        expect(ended.text).toContain('Your seat in this room has ended.');
        expect(ended.text).not.toContain('Waiting for the next game');
    });
});

describe('six players who answer at the same moment', () => {
    it.each([0, 900])('cost one request for each answer while a request takes %i ms', async (delayMs) => {
        const names = ['ada', 'ben', 'cleo', 'dot', 'eli', 'fay'];
        room = createTriviaRoom(...names);
        const opened = names.map((name) => open(name));
        names.forEach((name) => room.pages.get(name)!.delayMs = delayMs);
        await wait(room, 500);
        opened[0].press('Start game');
        await wait(room, 4_000);
        for (const question of [1, 2, 3, 4, 5]) {
            opened.forEach((shown) => shown.choose(rightChoices[question - 1]));
            opened.forEach((shown) => shown.press('Confirm answer'));
            await wait(room, 12_000);
            opened.forEach(({ text }) => expect(text).toContain('Your answer · ' + rightLetters[question - 1]));
            if (question < 5) {
                opened[0].press('Next question');
                await wait(room, 4_000);
            }
        }
        const count = (action: RoomMoveListChange['action']) => room.sent.filter(({ change }) => change.action === action).length;
        // One answer of each seat to each question, and the way from each question to the next.
        expect(count('append')).toBe(6 * 5 + 4);
        expect(opened[0].text).toContain('The players’ pages agree on this result.');
        expect(count('report')).toBe(6);
        expect(room.sent).toHaveLength(1 + 34 + 6);
    });
});

describe('the end of a quiz', () => {
    it('comes with the last answer, and the players’ pages agree on the result by themselves', async () => {
        const [ada] = await startQuiz();
        await answerBefore(5);
        ada.answer('Twelve');
        await wait(room, 300);
        play('ben', { kind: 'answer', question: 5, letter: 'B' });
        await wait(room, 2_000);
        expect(ada.text).toContain('The players’ pages agree on this result.');
        expect(ada.text).toContain('Atlas5 pts');
        expect(ada.has('Next question')).toBe(false);
    });

    it('stays the same when an answer arrives after the reports, and nobody reports more often than needed', async () => {
        const [ada, ben] = await startQuiz();
        await answerBefore(5);
        ada.answer('Twelve');
        await wait(room, 19_000);
        room.pages.get('ben')!.delayMs = 9_000;
        ben.answer('Six');
        await wait(room, 8_000);
        expect(room.record!.reports).toMatchObject([{ seat: 1 }]);
        const [report] = room.record!.reports;
        await wait(room, 60_000);
        expect(room.moves.at(-1)).toMatchObject({ seat: 2, value: { kind: 'answer', question: 5 } });
        expect(room.record!.reports).toEqual([report, { ...report, seat: 2 }]);
        expect(ada.text).toContain('The players’ pages agree on this result.');
        expect(room.sentBy('ada', 'report')).toHaveLength(2);
        // Ben's page waits for the answer to its own move before it reports.
        expect(room.sentBy('ben', 'report')).toHaveLength(1);
    });

    it('comes from the first page that is still open, when an answer stays away', async () => {
        room = createTriviaRoom('ada', 'ben', 'cleo');
        open('cleo');
        const [ada] = await startQuiz();
        for (const question of [1, 2, 3, 4]) {
            await wait(room, 24_500);
            play('ben', { kind: 'next', question });
            await wait(room, 500);
        }
        leave(ada);
        const before = room.moves.length;
        await wait(room, 25_000);
        expect(room.moves).toHaveLength(before);
        await wait(room, 1_000);
        expect(room.moves.slice(before)).toMatchObject([{ seat: 2, value: { kind: 'next', question: 5 } }]);
        await wait(room, 3_000);
        expect(room.moves).toHaveLength(before + 1);
    });

    it('lets any player start the next quiz, with who is there', async () => {
        room = createTriviaRoom('ada', 'ben', 'cleo');
        const [ada, ben] = await startQuiz();
        const late = open('cleo');
        await answerBefore(5);
        ada.answer('Twelve');
        await wait(room, 300);
        ben.answer('Six');
        expect(ada.has('Play again')).toBe(false);
        await wait(room, 2_000);
        expect(ada.canPress('Play again')).toBe(true);
        late.press('Play again');
        await wait(room, 1_000);
        for (const shown of [ada, ben, late]) {
            expect(shown.text).toContain('Question 1 of 5');
            expect(shown.canAnswer).toBe(true);
        }
    });

    it('offers no second quiz in a court', async () => {
        room = new SimulatedCourt(PARTY_COURT);
        const ada = open('ada', court);
        open('ben', court);
        await wait(room, 500);
        ada.press('Start game');
        await wait(room, 500);
        await answerBefore(5);
        ada.answer('Twelve');
        await wait(room, 300);
        play('ben', { kind: 'answer', question: 5, letter: 'A' });
        await wait(room, 2_000);
        expect(ada.text).toContain('The players’ pages agree on this result.');
        expect(ada.has('Play again')).toBe(false);
    });
});
