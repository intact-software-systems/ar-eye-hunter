import { expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { replayBeaconRace } from '../../../apps/rallar-party/src/replay-beacon-race.ts';
import { firstCutoff, openedAtEpochMs, playWholeRace, RaceList } from './beacon-race-list.ts';

it('waits in heat one, which opens ten seconds after the list and lasts twenty', () => {
    const race = new RaceList(2);
    const { players, earlierHeats, heat, isOver } = race.replay();
    expect({ earlierHeats, isOver }).toEqual({ earlierHeats: [], isOver: false });
    expect(players).toEqual([
        { seat: 1, principalId: 'guest-1', alias: 'Alba' },
        { seat: 2, principalId: 'guest-2', alias: 'Dawn' }
    ]);
    expect(heat).toMatchObject({
        heat: 1,
        opens: openedAtEpochMs + 10_000,
        closes: firstCutoff,
        closed: false,
        counts: [null, null],
        missingSeats: [1, 2]
    });
    expect(heat.words.length).toBeGreaterThanOrEqual(60);
    expect(race.ranks()).toBeNull();
});

it('takes the words from the list and its opening time, so that nobody knows them before the start', () => {
    const { list } = new RaceList(2);
    const words = replayBeaconRace('en', list, []).heat.words;
    expect(replayBeaconRace('en', { ...list, openedAtEpochMs: openedAtEpochMs + 1 }, []).heat.words).not.toEqual(words);
    expect(replayBeaconRace('en', { ...list, listId: 'race-2' }, []).heat.words).not.toEqual(words);
});

it('plays a whole race of six players', () => {
    const race = playWholeRace([12, 30, 0, 25, 31, 7]);
    const { earlierHeats, heat, standings, isOver } = race.replay();
    expect(isOver).toBe(true);
    expect([...earlierHeats, heat].map(({ opens, closes, closed }) => [opens, closes, closed])).toEqual(
        [0, 1, 2, 3, 4].map((index) => [openedAtEpochMs + 10_000 + index * 25_000, firstCutoff + index * 25_000, true])
    );
    expect(heat).toMatchObject({ heat: 5, counts: [12, 30, 0, 25, 31, 7], missingSeats: [] });
    expect(standings.map(({ alias, rank }) => [rank, alias])).toEqual([
        [1, 'Luna'],
        [2, 'Dawn'],
        [3, 'Finn'],
        [4, 'Alba'],
        [5, 'Reef'],
        [6, 'Echo']
    ]);
    expect(standings[5].points).toBe(0);
    for (const { seat, points } of standings) {
        const heatPoints = [...earlierHeats, heat].map((played) => played.standings.find((row) => row.seat === seat)!.points);
        expect(points).toBe(heatPoints.reduce((total, current) => total + current, 0));
    }
    expect(race.ranks()).toEqual([4, 2, 6, 3, 1, 5]);
});

it('gives the letters of each completed word as points, over as many laps as were typed', () => {
    const race = new RaceList(2);
    const { words } = race.replay().heat;
    race.score(1, firstCutoff, [3, words.length + 1]);
    const letters = words.map((word) => word.target.length);
    expect(race.replay().heat.standings).toEqual([
        { seat: 2, alias: 'Dawn', rank: 1, points: letters.reduce((total, count) => total + count, 0) + letters[0] },
        { seat: 1, alias: 'Alba', rank: 2, points: letters[0] + letters[1] + letters[2] }
    ]);
});

it('plays a race of two and ranks by the total, whoever won the last heat', () => {
    const race = new RaceList(2);
    let cutoff = firstCutoff;
    for (const [index, counts] of [[20, 5], [20, 5], [20, 5], [20, 5], [1, 2]].entries()) {
        race.score(index + 1, cutoff, counts);
        race.add(2, cutoff + 500, { kind: 'next', heat: index + 1 });
        cutoff += 23_500;
    }
    expect(race.replay().heat.standings[0]).toMatchObject({ seat: 2, rank: 1 });
    expect(race.ranks()).toEqual([1, 2]);
});

it('lets a tie share the rank and skips the next one', () => {
    const race = playWholeRace([10, 20, 20, 5]);
    expect(race.ranks()).toEqual([3, 1, 1, 4]);
    expect(race.replay().standings.map(({ rank }) => rank)).toEqual([1, 1, 3, 4]);
    expect(playWholeRace([0, 0]).ranks()).toEqual([1, 1]);
});

it('goes on without an absent player ten seconds after each cutoff and gives that player nothing', () => {
    const race = new RaceList(3);
    let cutoff = firstCutoff;
    for (let heat = 1; heat <= 5; heat += 1) {
        race.score(heat, cutoff, [8, 9]);
        expect(race.replay().heat).toMatchObject({ heat, closed: false, missingSeats: [3] });
        race.add(2, cutoff + 9_999, { kind: 'next', heat });
        expect(race.replay().heat).toMatchObject({ heat, closed: false });
        race.add(2, cutoff + 10_000, { kind: 'next', heat });
        cutoff += 33_000;
    }
    const over = race.replay();
    const { earlierHeats, heat, standings, isOver } = over;
    expect(isOver).toBe(true);
    expect(heat).toMatchObject({ closed: true, counts: [8, 9, null], missingSeats: [3] });
    expect(earlierHeats[3].closes).toBe(firstCutoff + 3 * 33_000);
    expect(standings[2]).toMatchObject({ seat: 3, points: 0, rank: 3 });
    expect(race.ranks()).toEqual([2, 1, 3]);
    race.add(3, cutoff, { kind: 'score', heat: 5, count: 90 });
    race.add(1, cutoff, { kind: 'next', heat: 5 });
    expect(race.replay()).toEqual(over);
});

it.each([1, 5])('gives the same race for every order in which the scores of heat %i land', (heat) => {
    const counts = [8, 9, 3];
    const races = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]].map((seats) => {
        const { moves } = playWholeRace(counts);
        const race = new RaceList(3);
        race.moves.push(...moves.slice(0, (heat - 1) * 4));
        const { closes } = race.replay().heat;
        seats.forEach((seat, index) => race.add(seat, closes + index, { kind: 'score', heat, count: counts[seat - 1] }));
        return race.replay();
    });
    expect(races[0]).toMatchObject({ heat: { heat, closed: true, counts }, isOver: heat === 5 });
    races.forEach((race) => expect(race).toEqual(races[0]));
});

it('does not count a score that arrives after the heat was ended', () => {
    const race = new RaceList(2);
    race.score(1, firstCutoff, [4]);
    race.add(1, firstCutoff + 10_000, { kind: 'next', heat: 1 });
    race.add(2, firstCutoff + 10_001, { kind: 'score', heat: 1, count: 40 });
    const { earlierHeats, heat } = race.replay();
    expect(earlierHeats).toHaveLength(1);
    expect(earlierHeats[0]).toMatchObject({ counts: [4, null], closed: true });
    expect(heat).toMatchObject({ heat: 2, opens: firstCutoff + 13_000, closes: firstCutoff + 33_000, counts: [null, null] });
});

it.each<readonly [string, ApiJsonValue]>([
    ['no object', 'score'],
    ['nothing', null],
    ['a list', [1]],
    ['an unknown kind', { kind: 'start', heat: 1 }],
    ['a score without a count', { kind: 'score', heat: 1 }],
    ['a score with a field too many', { kind: 'score', heat: 1, count: 3, seat: 2 }],
    ['a next with a field too many', { kind: 'next', heat: 1, count: 3 }],
    ['a score for a later heat', { kind: 'score', heat: 2, count: 3 }],
    ['a score for no heat', { kind: 'score', heat: 0, count: 3 }],
    ['a heat as text', { kind: 'score', heat: '1', count: 3 }],
    ['a next for a later heat', { kind: 'next', heat: 2 }],
    ['a negative count', { kind: 'score', heat: 1, count: -1 }],
    ['half a word', { kind: 'score', heat: 1, count: 1.5 }],
    ['a count as text', { kind: 'score', heat: 1, count: '3' }],
    ['a count beyond safe integers', { kind: 'score', heat: 1, count: 2 ** 53 }],
    ['more words than anybody can type', { kind: 'score', heat: 1, count: 1_001 }]
])('skips %s, and the seat can still score', (_case, value) => {
    const race = new RaceList(2);
    const before = race.replay();
    race.add(1, firstCutoff + 20_000, value);
    expect(race.replay()).toEqual(before);
    race.add(1, firstCutoff + 20_001, { kind: 'score', heat: 1, count: 1_000 });
    expect(race.replay().heat.counts).toEqual([1_000, null]);
});

it('skips a score before the cutoff, a second score and a seat that the list does not have', () => {
    const race = new RaceList(2);
    race.add(1, firstCutoff - 1, { kind: 'score', heat: 1, count: 3 });
    race.add(3, firstCutoff, { kind: 'score', heat: 1, count: 3 });
    race.add(3, firstCutoff + 10_000, { kind: 'next', heat: 1 });
    expect(race.replay()).toEqual(new RaceList(2).replay());
    race.add(1, firstCutoff, { kind: 'score', heat: 1, count: 5 });
    race.add(1, firstCutoff + 1, { kind: 'score', heat: 1, count: 50 });
    expect(race.replay().heat).toMatchObject({ heat: 1, counts: [5, null] });
});

it('skips a next that comes too early or a second time', () => {
    const race = new RaceList(2);
    race.score(1, firstCutoff, [5]);
    race.add(1, firstCutoff + 9_999, { kind: 'next', heat: 1 });
    expect(race.replay().heat.heat).toBe(1);
    race.add(2, firstCutoff + 9_999, { kind: 'score', heat: 1, count: 6 });
    expect(race.replay().heat).toMatchObject({ heat: 1, closed: true, missingSeats: [] });
    race.add(1, firstCutoff + 9_999, { kind: 'next', heat: 1 });
    const second = race.replay();
    race.add(2, firstCutoff + 50_000, { kind: 'next', heat: 1 });
    expect(second.heat).toMatchObject({ heat: 2, opens: firstCutoff + 12_999 });
    expect(race.replay()).toEqual(second);
});

it('skips everything after the race is over', () => {
    const race = playWholeRace([5, 6]);
    const over = race.replay();
    const late = firstCutoff + 500_000;
    for (const heat of [5, 6]) {
        race.add(1, late, { kind: 'next', heat });
        race.add(1, late, { kind: 'score', heat, count: 90 });
    }
    expect(race.replay()).toEqual(over);
    expect(race.ranks()).toEqual([2, 1]);
});

it('gives two pages with the same moves the same race', () => {
    const race = playWholeRace([12, 30, 0, 25, 31, 7]);
    const secondPage = JSON.parse(JSON.stringify(race.moves)) as RoomMoveList.Move[];
    expect(replayBeaconRace('en', JSON.parse(JSON.stringify(race.list)), secondPage)).toEqual(race.replay());
});

it('never goes backwards from one move to the next', () => {
    const { list, moves } = playWholeRace([12, 30, 0, 25, 31, 7]);
    const pages = Array.from({ length: moves.length + 1 }, (_, count) => replayBeaconRace('en', list, moves.slice(0, count)));
    for (const [index, now] of pages.slice(1).entries()) {
        const before = pages[index];
        const heats = [...now.earlierHeats, now.heat];
        expect(now.heat.heat).toBeGreaterThanOrEqual(before.heat.heat);
        expect(heats.slice(0, before.earlierHeats.length)).toEqual(before.earlierHeats);
        const sameHeat = heats[before.heat.heat - 1];
        expect(sameHeat).toMatchObject({ opens: before.heat.opens, closes: before.heat.closes, words: before.heat.words });
        expect(before.heat.counts.map((count, seat) => count === null || count === sameHeat.counts[seat])).not.toContain(false);
        for (const { seat, points } of before.standings) {
            expect(now.standings.find((row) => row.seat === seat)!.points).toBeGreaterThanOrEqual(points);
        }
    }
    expect(pages.map((page) => page.isOver)).toEqual(pages.map((_, index) => index === moves.length));
});
