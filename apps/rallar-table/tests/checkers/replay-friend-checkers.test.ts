import { expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { replayFriendCheckers, resolveAlertSeats } from '../../src/checkers/replay-friend-checkers.ts';

type Played = readonly (readonly [seat: number, value: ApiJsonValue])[];
const replay = (played: Played) =>
    replayFriendCheckers(
        played.map(([seat, value], index): RoomMoveList.Move => ({ number: index + 1, seat, acceptedAtEpochMs: 1, value }))
    );
const red = { path: ['a3', 'b4'] };
const ivory = { path: ['h6', 'g5'] };
const resign = { resign: true } as const;
const rematch = { rematch: true } as const;
const second: Played = [[1, resign], [2, rematch], [1, rematch]];

it('starts with Red in seat one, and keeps the seats and swaps the colours in the next game', () => {
    expect(replay([[1, red]])).toMatchObject({ game: 1, redSeat: 1, match: { history: ['a3–b4'] } });
    expect(replay(second)).toMatchObject({ game: 2, redSeat: 2, rematchFrom: null, match: { revision: 0, history: [] } });
    expect(replay([...second, [1, red]]).match.revision).toBe(0);
    expect(replay([...second, [2, red], [1, ivory]]).match.history).toEqual(['a3–b4', 'h6–g5']);
    expect(replay([...second, [2, resign], [2, rematch], [1, rematch]])).toMatchObject({ game: 3, redSeat: 1 });
});

it('starts another game only once the other player takes the offer', () => {
    expect(replay([[1, resign], [1, rematch]])).toMatchObject({ game: 1, rematchFrom: 1 });
    expect(replay([[1, resign], [1, rematch], [1, rematch]])).toMatchObject({ game: 1, rematchFrom: 1 });
});

it.each<readonly [string, Played]>([
    ['an offer while the game goes on', [[1, rematch], [2, rematch]]],
    ['an offer with more in it', [[1, { rematch: true, redSeat: 1 }]]],
    ['an offer that is none', [[1, { rematch: false }]]],
    ['nothing', [[1, null]]]
])('skips %s', (_name, skipped) => {
    expect(replay([...skipped, [1, red]])).toEqual(replay([[1, red]]));
});

it('names the other seat when its player is the one to go on', () => {
    expect(resolveAlertSeats(replay([]), 1, red)).toEqual([2]);
    expect(resolveAlertSeats(replay([[1, red]]), 2, ivory)).toEqual([1]);
    expect(resolveAlertSeats(replay([[1, red]]), 1, resign)).toEqual([2]);
    expect(resolveAlertSeats(replay([[1, resign]]), 2, rematch)).toEqual([1]);
});

it('tells nobody when the same player goes on, so after taking an offer as the next Red', () => {
    expect(resolveAlertSeats(replay([[1, resign], [1, rematch]]), 2, rematch)).toEqual([]);
    expect(resolveAlertSeats(replay([[1, resign], [2, rematch]]), 1, rematch)).toEqual([2]);
});
