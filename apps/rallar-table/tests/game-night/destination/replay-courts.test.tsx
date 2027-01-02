import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { tableGames } from '../../../public-description.ts';
import { gamesBeyondReplay, replayedGames } from '../../../replayed-games.ts';
import { blackHole } from '../../../src/black-hole/black-hole.ts';
import { chineseCheckers } from '../../../src/chinese-checkers/chinese-checkers.ts';
import type { ReplayCourt } from '../../../src/game-night/destination/create-replay-court.tsx';
import { replayCourts } from '../../../src/game-night/destination/replay-courts.ts';
import { definitionFor } from '../../../src/go/go.ts';
import { harborTiles } from '../../../src/harbor-tiles/harbor-tiles.ts';
import { nightMarket } from '../../../src/night-market/night-market.ts';
import type { PartyGame } from '../../../src/party/party-game.ts';
import { ridgeLines } from '../../../src/ridge-lines/ridge-lines.ts';
import type { TurnState } from '../../../src/table-match.ts';
import { randomGames, type PlayedGame } from './random-games.ts';

const resign = { resign: true };

// The first load of the boards takes longer than a test may.
await Promise.all(Object.values(replayCourts).map((load) => load()));

afterEach(() => {
    vi.restoreAllMocks();
});

const toList = (entries: readonly Pick<RoomMoveList.Move, 'seat' | 'value'>[]): RoomMoveList.Move[] =>
    entries.map(({ seat, value }, index) => ({ seat, value, number: index + 1, acceptedAtEpochMs: 1 }));

/** All that a page shows of the match, for the player of the seat. */
function toPage({ CourtTable }: ReplayCourt, moves: readonly RoomMoveList.Move[], seat: number): string {
    const view: RoomMatchView = {
        status: 'playing',
        isConnected: true,
        hasRead: true,
        error: null,
        isFull: true,
        seat,
        moves,
        ownMove: null,
        refusal: null,
        share: null
    };
    return renderToStaticMarkup(<CourtTable name="Game" view={view} play={() => {}} reconnect={null} seatEnd={null} />);
}

/** The ranks that the rules alone give a game, which ends by resignation when chance did not end it. */
function toEnding({ position, moves }: PlayedGame) {
    if (!position.result) {
        return { moves: [...moves, ...toList([{ seat: 2, value: resign }])], ranks: [1, 2] };
    }
    const { winner } = position.result;
    return { moves, ranks: winner === 'draw' ? [1, 1] : winner === 0 ? [1, 2] : [2, 1] };
}

function forbidChance() {
    const refuse = () => {
        throw new Error('A replay may use no chance and no clock.');
    };
    vi.spyOn(Math, 'random').mockImplementation(refuse);
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(refuse);
    vi.spyOn(crypto, 'randomUUID').mockImplementation(refuse);
    vi.spyOn(Date, 'now').mockImplementation(refuse);
}

it('replays or leaves out every two-seat game of Table', () => {
    const left = Object.keys(gamesBeyondReplay);
    expect(left).toHaveLength(13);
    expect([...replayedGames.map(({ id }) => id), ...left].sort()).toEqual(tableGames.map(({ id }) => id).sort());
    expect(Object.keys(replayCourts).sort()).toEqual(replayedGames.map(({ id }) => id).sort());
});

it.each(replayedGames)('$name gives two pages the same match without chance or a clock', async ({ id }) => {
    for (const seed of [11, 29]) {
        const played = randomGames[id](seed);
        const { moves, ranks } = toEnding(played);
        // Each call makes a court with its own replay, as on two pages.
        const [first, second] = [await replayCourts[id](), await replayCourts[id]()];
        forbidChance();
        expect(first.options.computeRanks(played.position.result ? moves.slice(0, -1) : played.moves)).toBeNull();
        expect(first.options.computeRanks(moves)).toEqual(ranks);
        for (const half of [moves.slice(0, Math.ceil(moves.length / 2)), moves]) {
            expect(toPage(first, half, 1)).toBe(toPage(second, half, 1));
        }
        vi.restoreAllMocks();
    }
});

it.each(replayedGames)('$name skips every entry that its rules refuse', async ({ id }) => {
    const played = randomGames[id](17);
    const { moves, ranks } = toEnding(played);
    const littered = toList(
        played.moves.flatMap((move, index) => {
            const { seat, value } = move;
            const refused = played.refused[index];
            const entries: ApiJsonValue[] = [null, 'resign', { resign: false }, { ...resign, seat }, { turn: {} }, { path: ['a1'] }, { turn: -1 }, []];
            return [
                { seat: 3 - seat, value },
                { seat, value: entries[index % entries.length] },
                ...(refused === undefined ? [] : [{ seat, value: refused }]),
                { seat, value: typeof value === 'object' && !Array.isArray(value) ? { ...value, winner: 0 } : null },
                move
            ];
        }).concat(moves.slice(played.moves.length))
    );
    const clean = await replayCourts[id]();
    const other = await replayCourts[id]();
    expect(other.options.computeRanks(littered)).toEqual(ranks);
    expect(toPage(other, littered, 2)).toBe(toPage(clean, moves, 2));
    expect(other.options.computeRanks([...littered, ...toList([{ seat: 1, value: resign }])])).toEqual(ranks);
});

it.each([
    toOpeningViews(blackHole),
    toOpeningViews(chineseCheckers),
    toOpeningViews(harborTiles),
    toOpeningViews(nightMarket),
    toOpeningViews(ridgeLines),
    toOpeningViews(definitionFor('go')),
    toOpeningViews(definitionFor('go-13')),
    toOpeningViews(definitionFor('go-19'))
])('$id shows both players the whole position', ({ views, position }) => {
    expect(views).toEqual([position, position]);
});

it.each(
    [['mancala', 29], ['reversi', 4], ['night-market', 29], ['ridge-lines', 29]] as const
)('%s lets a player move twice in a row', async (id, seed) => {
    const { moves } = randomGames[id](seed);
    const second = moves.findIndex(({ seat }, index) => seat === moves[index - 1]?.seat);
    expect(second).toBeGreaterThan(0);
    const court = await replayCourts[id]();
    const { seat } = moves[second];
    expect(toPage(court, moves.slice(0, second), seat)).toContain('Your turn');
    expect(toPage(court, moves.slice(0, second), 3 - seat)).toContain('Opponent’s turn');
});

it('keeps every entry so short that only the number of moves can fill a list', () => {
    const longestPath = { path: Array.from({ length: 13 }, () => 'a1') };
    const entries = [longestPath, resign, ...replayedGames.flatMap(({ id }) => randomGames[id](11).moves.map(({ value }) => value))];
    const longest = Math.max(...entries.map((value) => JSON.stringify(value).length));
    expect(longest * ROOM_MOVE_LIST_LIMITS.moves).toBeLessThan(ROOM_MOVE_LIST_LIMITS.listBytes);
});

function toOpeningViews<P extends TurnState<number>, A>({ id, rules, view }: PartyGame<P, A, P>) {
    const position = rules(2).initial();
    return { id, position, views: [view(position, 0), view(position, 1)] };
}
