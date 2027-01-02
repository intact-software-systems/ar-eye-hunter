import { beforeEach, expect, it } from 'vitest';

import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';

import { seats, type Seat } from '../../../apps/rallar-cards/src/card-seats.ts';
import { computePlayError } from '../../../apps/rallar-cards/src/hearts/hearts-rules.ts';
import {
    computeHeartsRanks,
    computeNextHeartsDeal,
    computeRequiredLacks,
    findHeartsDeal,
    replayHeartsMatch,
    toHeartsHand
} from '../../../apps/rallar-cards/src/hearts/replay-hearts-match.ts';
import { createWatchedRoom, SimulatedCourt } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';

const names = ['ada', 'ben', 'cy', 'dot'];

const rules = { matchId: null, computeRanks: computeHeartsRanks, findDeal: findHeartsDeal };

let room: SimulatedCourt;

beforeEach(() => room = new SimulatedCourt(createWatchedRoom(names, names.length)));

const match = () => replayHeartsMatch(room.moves);
const hand = (seat: Seat) => toHeartsHand(match(), room.view(names[seat]).share!);

async function openAll(pageRules: Partial<RoomMatchRules> = rules) {
    const pages = names.map((name) => room.open(name, pageRules));
    await room.advance(1_000);
    return pages;
}

/** The pages deal and pass, and then play this many of the hand's 52 cards. */
async function playHand(cards = 52): Promise<void> {
    const page = (seat: Seat) => room.pages.get(names[seat])!.match;
    page(2).deal(computeNextHeartsDeal(match()));
    await room.advance(1_000);
    if (match().phase === 'pass') {
        seats.forEach((seat) => page(seat).pass(match().deal!, hand(seat).slice(0, 3)));
        await room.advance(1_000);
    }
    await playCards(cards);
}

async function playCards(cards: number): Promise<void> {
    for (let played = 0; played < cards; played += 1) {
        const { table, deal } = match();
        const turn = table.turn ?? seats.find((seat) => hand(seat).includes('♣2'))!;
        const before = room.moves.length;
        const card = hand(turn).find((choice) => !computePlayError(table, hand(turn), choice))!;
        room.pages.get(names[turn])!.match.play({ card }, {
            deal: deal!,
            holds: [card],
            lacks: computeRequiredLacks(match(), card)
        });
        await room.advance(100);
        expect(room.moves).toHaveLength(before + 1);
        expect(room.view(names[turn]).refusal).toBeNull();
    }
}

it('plays a hand between four open pages, each with nothing but the public list and its own share', async () => {
    const pages = await openAll();
    const watcher = room.open('eve', rules);
    await room.advance(1_000);
    await playHand();
    names.forEach((name) => expect(room.view(name).ownMove).toBeNull());
    expect(room.moves).toHaveLength(1 + 4 + 52);
    expect(match().scores.reduce((sum, points) => sum + points, 0) % 26).toBe(0);
    expect(names.map((name) => replayHeartsMatch(room.view(name).moves))).toEqual(names.map(match));
    expect(watcher.match.getView()).toMatchObject({ seat: null, share: null });
    expect(pages.map(({ shareReads }) => shareReads)).toEqual([2, 2, 2, 2]);
    expect(watcher.shareReads).toBe(0);
});

it('ends a match that one player left before the result, and plays again once that player is back', async () => {
    // One hand is enough here: its points rank the players.
    const computeRanks: RoomMatchRules['computeRanks'] = (moves) => {
        const { handNumber, phase, scores } = replayHeartsMatch(moves);
        return handNumber === 1 && phase === 'deal' ? scores.map((points) => 1 + scores.filter((other) => other < points).length) : null;
    };
    const shortRules = { ...rules, computeRanks };
    const dot = (await openAll(shortRules))[3];
    await playHand(51);
    // Without the last card Dot's page does not know that the match is over, so it reports nothing.
    dot.hearsNotices = false;
    await playCards(1);
    room.close('dot');
    await room.advance(1_000);
    for (const name of names.slice(0, 3)) {
        expect(room.view(name)).toMatchObject({ status: 'agreed', isFull: false });
    }

    room.pages.get('ada')!.match.playAgain();
    await room.advance(1_000);
    expect(room.view('ben').status).toBe('agreed');
    room.open('dot', shortRules);
    await room.advance(1_000);
    expect(room.sentBy('dot', 'report')).toEqual([]);
    for (const [index, name] of names.entries()) {
        expect(room.view(name)).toMatchObject({ status: 'playing', seat: index + 1, moves: [], refusal: null });
    }
});
