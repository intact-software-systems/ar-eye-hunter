// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import {
    BeaconBrowser,
    BeaconPage,
    startBeaconClock,
    wait,
    type BeaconPageOptions
} from './beacon-page.ts';
import { firstCutoff, openedAtEpochMs, playWholeRace, RaceList } from './beacon-race-list.ts';

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

const seatEnd = 'Your seat in this room has ended.';

let browser: BeaconBrowser;
let race: RaceList;
const pages: BeaconPage[] = [];

beforeEach(() => {
    startBeaconClock();
    browser = new BeaconBrowser();
    race = new RaceList(2);
    Object.assign(page.rallar, browser.toRallar());
});

afterEach(() => {
    pages.splice(0).forEach((opened) => opened.close());
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function open(options: BeaconPageOptions, shown = race): BeaconPage {
    const opened = new BeaconPage(browser, shown, options);
    pages.push(opened);
    return opened;
}

function waitUntil(epochMs: number): Promise<void> {
    return wait(epochMs - browser.now());
}

describe('a heat', () => {
    it('counts down from ten with the server’s clock, then shows the seconds left', async () => {
        const racer = open({ seat: 1 });
        await wait(0);
        for (const seconds of [10, 9, 8]) {
            expect(racer.text).toContain('Get ready · ' + seconds);
            expect(racer.target).toBeUndefined();
            await wait(1_000);
        }
        await waitUntil(openedAtEpochMs + 10_000);
        await wait(0);
        expect(racer.container.querySelector('header b')?.textContent).toBe('20');
        expect(racer.target).toBe(race.replay().heat.words[0].target);
        await waitUntil(firstCutoff + 250);
        expect(racer.text).toContain('Time up');
        expect(racer.input).toBeNull();
    });

    it('lets the player open a keyboard before the start and keeps it, without counting early text', async () => {
        const racer = open({ seat: 1 });
        await wait(0);
        const input = racer.input!;
        expect(document.activeElement).not.toBe(input);
        input.focus();
        racer.type(race.replay().heat.words[0].target);
        expect(input.value).toBe('');
        expect(racer.text).not.toContain(race.replay().heat.words[0].target);
        browser.uncertaintyMs = 500;
        await waitUntil(openedAtEpochMs + 10_250);
        expect(racer.target).toBeUndefined();
        await wait(500);
        expect(racer.target).toBeDefined();
        expect(racer.input).toBe(input);
        expect(document.activeElement).toBe(input);
        expect(racer.text).toContain('Windows lit · 0');
    });

    it('goes on to the next word and sends a beam with every third window', async () => {
        const racer = open({ seat: 1 });
        const { words } = race.replay().heat;
        await waitUntil(openedAtEpochMs + 11_000);
        racer.typeWords(2);
        expect(racer.target).toBe(words[2].target);
        expect(racer.container.querySelector('[data-beam=true]')).toBeNull();
        racer.typeWords(1);
        const beam = racer.container.querySelector('[data-beam=true]');
        expect(beam).not.toBeNull();
        racer.typeWords(2);
        expect(racer.container.querySelector('[data-beam=true]')).toBe(beam);
        racer.typeWords(1);
        expect(racer.container.querySelector('[data-beam=true]')).not.toBe(beam);
        expect(racer.text).toContain('Windows lit · 6');
    });

    it('goes back to the first word after the last one', async () => {
        const racer = open({ seat: 1 });
        const { words } = race.replay().heat;
        await waitUntil(openedAtEpochMs + 11_000);
        racer.typeWords(words.length);
        expect(racer.target).toBe(words[0].target);
    });

    it('does not count a word that the server’s clock has overtaken', async () => {
        await wait(100);
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff - 50);
        racer.typeWords(1);
        await waitUntil(firstCutoff + 10);
        expect(racer.target).toBeDefined();
        racer.typeWords(1);
        await waitUntil(firstCutoff + 250);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 1, count: 1 }]);
    });
});

describe('the score of a heat', () => {
    it('goes out once, right after the cutoff', async () => {
        const racer = open({ seat: 2 });
        await waitUntil(openedAtEpochMs + 11_000);
        racer.typeWords(3);
        await waitUntil(firstCutoff - 10);
        expect(racer.played).toEqual([]);
        await waitUntil(firstCutoff + 60);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 1, count: 3 }]);
        await wait(5_000);
        expect(racer.played).toHaveLength(1);
        racer.accept();
        await wait(20_000);
        expect(racer.played).toHaveLength(1);
        expect(race.replay().heat.counts).toEqual([null, 3]);
    });

    it('goes out from every seat at the same moment and counts wherever it lands', async () => {
        race = new RaceList(6);
        const racers = [1, 2, 3, 4, 5, 6].map((seat) => open({ seat }));
        await waitUntil(firstCutoff + 60);
        expect(racers.map(({ played }) => played.map(({ landsAnywhere }) => landsAnywhere))).toEqual(
            racers.map(() => [true])
        );
        racers.toReversed().forEach((racer) => racer.accept());
        expect(race.replay().heat).toMatchObject({ closed: true, counts: [0, 0, 0, 0, 0, 0] });
        racers.forEach((racer) => racer.show());
        await wait(5_000);
        expect(racers.map(({ played }) => played.length)).toEqual([1, 1, 1, 1, 1, 1]);
    });

    it('goes out from all others well before a heat can end without it, although the first seat stays away', async () => {
        race = new RaceList(6);
        const racers = [2, 3, 4, 5, 6].map((seat) => open({ seat }));
        await waitUntil(firstCutoff + 4_300);
        expect(racers.map(({ played }) => played.length)).toEqual([1, 1, 1, 1, 1]);
        expect(race.replay().heat.endsFrom).toBe(firstCutoff + 10_000);
    });

    it('waits while the clock is not sure of the cutoff', async () => {
        browser.uncertaintyMs = 1_000;
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff + 900);
        expect(racer.played).toEqual([]);
        await wait(150);
        expect(racer.played).toHaveLength(1);
    });

    it('keeps the words of a page that reloads in the middle of a heat', async () => {
        const before = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        before.typeWords(4);
        before.close();
        pages.splice(0);
        const after = open({ seat: 1 });
        await wait(0);
        expect(after.text).toContain('Windows lit · 4');
        expect(after.target).toBe(race.replay().heat.words[4].target);
        after.typeWords(1);
        await waitUntil(firstCutoff + 250);
        expect(after.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 1, count: 5 }]);
    });

    it('goes out again when the list stamped it before the cutoff', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff + 200);
        race.add(1, firstCutoff - 1, racer.played[0].value);
        racer.show({ ownMove: null });
        await wait(0);
        expect(racer.played).toHaveLength(2);
    });

    it('ends with a refusal that stays true, and says so', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff + 200);
        racer.refuse('move-limit');
        await wait(20_000);
        expect(racer.played).toHaveLength(1);
        expect(racer.text).toContain('Your move did not count, because this game has reached its longest length.');
    });

    it('goes out from a page that comes back late, while the heat is open', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        racer.typeWords(2);
        browser.isConnected = false;
        racer.show({ isConnected: false });
        await waitUntil(firstCutoff + 60_000);
        expect(racer.played).toEqual([]);
        browser.isConnected = true;
        racer.show({ isConnected: true });
        await wait(100);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 1, count: 2 }]);
    });

    it('does not go out for a heat that was ended without it, and the next heat starts from nothing', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        racer.typeWords(2);
        racer.show({ isConnected: false });
        race.add(2, firstCutoff, { kind: 'score', heat: 1, count: 7 });
        race.add(2, firstCutoff + 10_000, { kind: 'next', heat: 1 });
        await waitUntil(firstCutoff + 14_000);
        racer.show({ isConnected: true });
        await wait(1_000);
        expect(racer.text).toContain('Windows lit · 0');
        racer.typeWords(1);
        expect(racer.played).toEqual([]);
        expect(Object.keys(sessionStorage)).toHaveLength(1);
        await waitUntil(firstCutoff + 33_200);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 2, count: 1 }]);
    });
});

describe('going on', () => {
    it('offers the next heat to every seat once all scores are in', async () => {
        const racer = open({ seat: 2 });
        await waitUntil(firstCutoff - 1_000);
        expect(racer.button('Next heat')).toBeUndefined();
        race.score(1, firstCutoff, [4]);
        await waitUntil(firstCutoff + 300);
        racer.show();
        await wait(0);
        expect(racer.text).toContain('Score missing · Dawn');
        racer.accept();
        expect(racer.text).not.toContain('Score missing');
        expect(racer.canPress('Next heat')).toBe(true);
        racer.press('Next heat');
        expect(racer.played.at(-1)!.value).toEqual({ kind: 'next', heat: 1 });
        expect(racer.canPress('Next heat')).toBe(false);
        racer.accept();
        await wait(0);
        expect(racer.text).toContain('Heat 2 / 5');
        expect(racer.text).toContain('Get ready · 3');
    });

    it('offers it ten seconds after the cutoff when a score is missing', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff + 200);
        racer.accept();
        await waitUntil(firstCutoff + 9_900);
        expect(racer.canPress('Next heat')).toBe(false);
        expect(racer.text).toContain('Score missing · Dawn');
        expect(racer.text).toContain('No score');
        await waitUntil(firstCutoff + 10_100);
        expect(racer.canPress('Next heat')).toBe(true);
    });

    it('ends the last heat by itself in the turn of the seat when a score stays away', async () => {
        const { moves } = playWholeRace([4, 9, 1]);
        race = new RaceList(3);
        race.moves.push(...moves.slice(0, -2));
        const { closes } = race.replay().heat;
        const racer = open({ seat: 2 });
        await waitUntil(closes + 400);
        racer.accept();
        await waitUntil(closes + 11_900);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'score', heat: 5, count: 0 }]);
        expect(racer.button('Next heat')).toBeUndefined();
        await waitUntil(closes + 12_100);
        expect(racer.played.slice(1).map(({ value }) => value)).toEqual([{ kind: 'next', heat: 5 }]);
        racer.accept();
        racer.show({ status: 'reporting' });
        expect(race.ranks()).toEqual([2, 1, 3]);
        expect(racer.text).toContain('Final standings');
        await wait(30_000);
        expect(racer.played).toHaveLength(2);
    });

    it('ends the last heat again after another move came first', async () => {
        const { moves } = playWholeRace([4, 9, 1]);
        race = new RaceList(3);
        race.moves.push(...moves.slice(0, -1));
        const { closes } = race.replay().heat;
        const racer = open({ seat: 2 });
        await waitUntil(closes + 12_100);
        expect(racer.played).toMatchObject([{ value: { kind: 'next', heat: 5 }, landsAnywhere: false }]);
        race.add(1, browser.now(), { kind: 'score', heat: 5, count: 4 });
        racer.refuse('number-conflict');
        await wait(0);
        expect(racer.played.map(({ value }) => value)).toEqual([{ kind: 'next', heat: 5 }, { kind: 'next', heat: 5 }]);
        racer.accept();
        expect(race.ranks()).toEqual([2, 1, 3]);
        await wait(30_000);
        expect(racer.played).toHaveLength(2);
    });

    it('says nothing when another racer ended the last heat first', async () => {
        const { moves } = playWholeRace([4, 9, 1]);
        race = new RaceList(3);
        race.moves.push(...moves.slice(0, -1));
        const { closes } = race.replay().heat;
        const racer = open({ seat: 2 });
        await waitUntil(closes + 12_100);
        race.add(1, browser.now(), { kind: 'next', heat: 5 });
        racer.refuse('number-conflict');
        await wait(30_000);
        expect(racer.played).toHaveLength(1);
        expect(racer.text).toContain('Final standings');
        expect(racer.text).not.toContain('did not count');
    });

    it('leaves the end of the last heat to a seat whose turn came first', async () => {
        const { moves } = playWholeRace([4, 9, 1]);
        race = new RaceList(3);
        race.moves.push(...moves.slice(0, -1));
        const { closes } = race.replay().heat;
        const racer = open({ seat: 2 });
        race.add(1, closes + 11_000, { kind: 'next', heat: 5 });
        racer.show({ status: 'report-missing' });
        await waitUntil(closes + 60_000);
        expect(racer.played).toEqual([]);
    });

    it('never ends an earlier heat by itself', async () => {
        race.score(1, firstCutoff, [4]);
        const racer = open({ seat: 1 });
        await waitUntil(firstCutoff + 120_000);
        expect(racer.played).toEqual([]);
    });
});

describe('live progress', () => {
    it('tells the others the whole count over direct connections only, while the heat runs', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        expect(browser.sent).toEqual([]);
        racer.typeWords(2);
        expect(browser.sent.map(({ value }) => value)).toEqual([
            { listId: 'race-1', heat: 1, count: 1 },
            { listId: 'race-1', heat: 1, count: 2 }
        ]);
        expect(browser.sent.every(({ options }) => 'strategy' in options && options.strategy === 'rtc')).toBe(true);
        await waitUntil(firstCutoff + 20_000);
        expect(browser.sent).toHaveLength(2);
    });

    it('shows a racer’s count, and nothing from a stranger, a watcher, another heat or another race', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        const progress = { listId: 'race-1', heat: 1, count: 6 };
        const other = () => racer.container.querySelector('ul')?.textContent;
        expect(other()).toBe('Dawn · Windows lit · 0');
        for (const sender of ['stranger-session', 'watcher-session']) {
            browser.receive(sender, progress);
        }
        const changes: readonly ApiJsonObject[] = [{ heat: 2 }, { listId: 'race-2' }, { count: -1 }, { count: '6' }, { seat: 2 }];
        for (const change of changes) {
            browser.receive('guest-2-session', { ...progress, ...change });
        }
        expect(other()).toBe('Dawn · Windows lit · 0');
        browser.receive('guest-2-session', progress);
        expect(other()).toBe('Dawn · Windows lit · 6');
        browser.receive('guest-2-session', { ...progress, count: 5 });
        expect(other()).toBe('Dawn · Windows lit · 6');
    });

    it('is never part of a score', async () => {
        const racer = open({ seat: 1 });
        await waitUntil(openedAtEpochMs + 11_000);
        browser.receive('guest-1-session', { listId: 'race-1', heat: 1, count: 50 });
        browser.receive('guest-2-session', { listId: 'race-1', heat: 1, count: 50 });
        await waitUntil(firstCutoff + 200);
        racer.accept();
        expect(race.replay().heat.counts).toEqual([0, null]);
        expect(racer.text).not.toContain('50');
    });
});

describe.each([['the watcher', true], ['a late arrival', false]])('%s', (_who, isWatching) => {
    it('sees the race and its progress, and sends nothing', async () => {
        const visitor = open({ seat: null, isWatching });
        await waitUntil(openedAtEpochMs + 11_000);
        expect(visitor.text).toContain(isWatching ? 'Watching' : 'You can play in the next one.');
        expect(visitor.input).toBeNull();
        expect(visitor.target).toBeUndefined();
        browser.receive('guest-2-session', { listId: 'race-1', heat: 1, count: 6 });
        expect(visitor.text).toContain('Dawn · Windows lit · 6');
        race.score(1, firstCutoff, [4, 6]);
        await waitUntil(firstCutoff + 250);
        visitor.show();
        expect(visitor.text).toContain('Leaders · Dawn');
        expect(visitor.button('Next heat')).toBeUndefined();
        await wait(60_000);
        expect(visitor.played).toEqual([]);
        expect(browser.sent).toEqual([]);
    });
});

it('tells only someone who is signed in where a late visitor can go', () => {
    const visitor = open({ seat: null, isCourt: true });
    expect(visitor.text).toContain('This race has started.');
    const formerRacer = open({ seat: null, isCourt: true, seatEnd });
    expect(formerRacer.text).not.toContain('This race has started.');
});

it('says that the seat ended, and then offers no lobby', () => {
    const formerRacer = open({ seat: null, seatEnd });
    expect(formerRacer.text).toContain(seatEnd);
    formerRacer.show({ status: 'waiting-for-players', list: null });
    expect(formerRacer.text).toContain(seatEnd);
    expect(formerRacer.button('Start race')).toBeUndefined();
    expect(formerRacer.input).toBeNull();
});

describe('the lobby', () => {
    it('shows who is here and lets everyone but a watcher start', () => {
        const racer = open({ seat: null });
        racer.showPlayers('guest-1');
        racer.show({ status: 'waiting-for-players', list: null });
        expect(racer.text).toContain('Waiting for at least two players.');
        expect(racer.canPress('Start race')).toBe(false);
        racer.showPlayers('guest-1', 'late');
        racer.show({ status: 'waiting-for-start', canStart: true });
        expect([...racer.container.querySelectorAll('ul li')].map((row) => row.textContent)).toEqual(['Alba ', 'Dawn You']);
        expect(racer.text).toContain('Anyone here can start.');
        expect(racer.text).toContain('Warm-up');
        racer.press('Start race');
        expect(racer.asked).toEqual(['start']);
        racer.show({ refusal: 'players-missing' });
        expect(racer.text).toContain('The race did not start. Try again.');
        racer.show({ status: 'opening', canStart: false, refusal: null });
        expect(racer.text).toContain('Starting the race…');
        const watcher = open({ seat: null, isWatching: true });
        watcher.show({ status: 'waiting-for-start', list: null });
        expect(watcher.text).toContain('Watching');
        expect(watcher.button('Start race')).toBeUndefined();
    });

    it('says that a race runs on other rules, and offers the next one once that may follow', () => {
        const racer = open({ seat: 1 });
        racer.show({ status: 'rules-differ' });
        expect(racer.text).toContain('another version of Beacon Dash');
        expect(racer.input).toBeNull();
        expect(racer.button('Play again')).toBeUndefined();
        racer.show({ canPlayAgain: true });
        racer.press('Play again');
        expect(racer.asked).toEqual(['play-again']);
        racer.show({ isConnected: false });
        expect(racer.canPress('Play again')).toBe(false);
    });

    it.each(['en', 'nb', 'ja'] as const)('in %s explains the rules and where a late visitor can go', (language) => {
        const lobby = open({ seat: null, language });
        lobby.show({ status: 'waiting-for-players', list: null });
        expect(lobby.text).toMatch(/shima.*sima.*5/);
        expect(open({ seat: null, language, isCourt: true }).text).toContain('Game Night');
        expect(open({ seat: null, language }).text).not.toContain('Game Night');
    });
});

describe('the end', () => {
    beforeEach(() => {
        race = playWholeRace([30, 12]);
    });

    it('shows the final standings and plays again once the race may be followed', () => {
        const racer = open({ seat: 2 });
        racer.show({ status: 'reporting' });
        expect(racer.text).toContain('Winners · Alba');
        expect(racer.button('Play again')).toBeUndefined();
        racer.show({ status: 'agreed', canPlayAgain: true });
        expect([...racer.container.querySelectorAll('ol b')].map((rank) => rank.textContent)).toEqual(['1', '2']);
        racer.press('Play again');
        expect(racer.asked).toEqual(['play-again']);
        racer.show({ isConnected: false });
        expect(racer.canPress('Play again')).toBe(false);
        for (const options of [{ seat: 2, isCourt: true }, { seat: null, isWatching: true }]) {
            const other = open(options);
            other.show({ status: 'agreed' });
            expect(other.text).toContain('Final standings');
            expect(other.button('Play again')).toBeUndefined();
        }
    });

    it.each(
        [
            ['en', 'Play again'],
            ['nb', 'Spill igjen'],
            ['ja', 'もう一度遊ぶ']
        ] as const
    )('in %s offers a newcomer the next race once every racer of an unfinished one left', async (language, again) => {
        race = new RaceList(2);
        const visitor = open({ seat: null, language });
        await wait(0);
        expect(visitor.button(again)).toBeUndefined();
        visitor.show({ canPlayAgain: true });
        visitor.press(again);
        expect(visitor.asked).toEqual(['play-again']);
    });

    it('speaks of a confirmed result only in a court, and of different results everywhere', () => {
        const words = {
            reporting: 'Saving the result…',
            'report-missing': 'Waiting for every racer’s page to confirm the result.',
            agreed: 'Every racer’s page confirmed the result.'
        };
        const court = open({ seat: 2, isCourt: true });
        const privateRace = open({ seat: 2 });
        for (const [status, text] of Object.entries(words) as [keyof typeof words, string][]) {
            court.show({ status });
            expect(court.text).toContain(text);
            privateRace.show({ status });
            expect(privateRace.text).not.toContain(text);
        }
        for (const racer of [court, privateRace]) {
            racer.show({ status: 'disputed' });
            expect(racer.text).toContain('different results');
        }
    });

    it.each(
        [
            ['en', 'Not here now · Dawn', 'opens this game again from Game Night'],
            ['nb', 'Ikke her nå · Dawn', 'åpner spillet på nytt fra Game Night'],
            ['ja', '現在ここにいない人 · Dawn', 'Game Night からこのゲームをもう一度開いてください']
        ] as const
    )('in %s names who is away while a court waits for its result, and how that ends', (language, absent, advice) => {
        const racer = open({ seat: 1, isCourt: true, language });
        racer.show({ status: 'report-missing' });
        expect(racer.text).not.toContain(advice);
        racer.showPlayers('guest-1');
        expect(racer.text).toContain(absent);
        expect(racer.text).toContain(advice);
        racer.show({ status: 'agreed' });
        expect(racer.text).not.toContain(advice);
        const privateRacer = open({ seat: 1, language });
        privateRacer.showPlayers('guest-1');
        privateRacer.show({ status: 'report-missing' });
        expect(privateRacer.text).not.toContain(advice);
    });

    it('announces heats and results in one live region that stays, without the ticking timer', async () => {
        const moves = race.moves.splice(0);
        const racer = open({ seat: 1 });
        racer.show({ status: 'waiting-for-start', list: null });
        const status = racer.container.querySelector('[aria-live="polite"][aria-atomic="true"]:empty');
        expect(status).not.toBeNull();
        racer.show({ status: 'playing', list: race.list });
        await wait(0);
        expect(status?.textContent).toBe('Heat 1 / 5');
        race.moves.push(...moves.slice(0, 2));
        racer.show();
        expect(status?.textContent).toMatch(/^Heat 1 \/ 5Leaders · Alba · Points · \d+$/);
        race.moves.push(moves[2]);
        racer.show();
        expect(status?.textContent).toBe('Heat 2 / 5');
        race.moves.push(...moves.slice(3));
        racer.show({ status: 'agreed' });
        expect(status?.textContent).toMatch(/^Final standingsWinners · Alba/);
        expect(status?.isConnected).toBe(true);
    });
});
