import { expect, it } from 'vitest';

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
import { SimulatedCourt, toPrivateRoomSnapshot } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';

const names = ['ada', 'ben', 'cy', 'dot'];

it('plays a hand between four open pages, each with nothing but the public list and its own share', async () => {
    const room = new SimulatedCourt(toPrivateRoomSnapshot(names, 'eve'));
    const pages = names.map((name) => room.open(name, { matchId: null, computeRanks: computeHeartsRanks, findDeal: findHeartsDeal }));
    const watcher = room.open('eve', { matchId: null, computeRanks: computeHeartsRanks, findDeal: findHeartsDeal });
    await room.advance(1_000);
    const match = () => replayHeartsMatch(room.moves);
    const hand = (seat: Seat) => toHeartsHand(match(), room.view(names[seat]).share!);

    pages[2].match.deal(computeNextHeartsDeal(match()));
    await room.advance(1_000);
    seats.forEach((seat) => pages[seat].match.pass(1, hand(seat).slice(0, 3)));
    await room.advance(1_000);
    while (match().phase === 'play') {
        const { table } = match();
        const turn = table.turn ?? seats.find((seat) => hand(seat).includes('♣2'))!;
        const card = hand(turn).find((choice) => !computePlayError(table, hand(turn), choice))!;
        pages[turn].match.play({ card }, { proof: { deal: 1, holds: [card], lacks: computeRequiredLacks(match(), card) } });
        await room.advance(100);
        expect(room.view(names[turn])).toMatchObject({ ownMove: null, refusal: null });
    }

    expect(room.moves).toHaveLength(1 + 4 + 52);
    expect(match().scores.reduce((sum, points) => sum + points, 0) % 26).toBe(0);
    expect(names.map((name) => replayHeartsMatch(room.view(name).moves))).toEqual(names.map(match));
    expect(watcher.match.getView()).toMatchObject({ seat: null, share: null });
    expect(pages.map(({ shareReads }) => shareReads)).toEqual([2, 2, 2, 2]);
    expect(watcher.shareReads).toBe(0);
});
