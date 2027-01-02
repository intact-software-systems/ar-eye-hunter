// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    beforeAll,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import type { ReplayedGame } from '../../../public-description.ts';
import { replayCourts } from '../../../src/game-night/destination/replay-courts.ts';

interface CourtExpectation {
    readonly colours: readonly [string, string];
    /** What a board that takes no move still shows until the match ends, for the games whose board shows the end. */
    readonly untilEnd?: string;
    /** What lies on the other side for seat two, where that is not the board's buttons. */
    readonly turned?: string;
}

interface MountSeat {
    readonly game: ReplayedGame;
    readonly seat: number;
    readonly play: (value: ApiJsonValue) => void;
}

interface SeatPage {
    readonly page: HTMLElement;
    readonly show: (view: Partial<RoomMatchView>) => void;
}

// There is no WebGL here, so each board stays flat.
vi.mock('../../../src/use-board-scene.ts', () => ({ useBoardScene: () => ({ canvas: null, visible: false }) }));

const turnsToPlay = 8;
const mostPressesForATurn = 300;

const redAndBlue = { colours: ['Red', 'Blue'] } as const;
const goBoard = { colours: ['Black', 'White'], untilEnd: 'Pass' } as const;
const courts: Readonly<Record<ReplayedGame, CourtExpectation>> = {
    checkers: { colours: ['Red', 'Ivory'] },
    chess: { colours: ['White', 'Black'] },
    'four-in-a-row': { colours: ['Red', 'Gold'] },
    hex: redAndBlue,
    hnefatafl: { colours: ['Attackers', 'Defenders'] },
    mancala: { colours: ['Teal', 'Amber'], untilEnd: 'Your store is on the right' },
    'nine-mens-morris': { colours: ['Ivory', 'Onyx'] },
    reversi: { colours: ['Black', 'White'] },
    shogi: { colours: ['Sente', 'Gote'] },
    xiangqi: { colours: ['Red', 'Black'] },
    'black-hole': redAndBlue,
    'chinese-checkers': { colours: ['Coral', 'Ocean'], untilEnd: 'Your goal has a bright border' },
    'harbor-tiles': redAndBlue,
    'night-market': { ...redAndBlue, untilEnd: 'Restock', turned: '.market-merchants b' },
    'ridge-lines': redAndBlue,
    go: goBoard,
    'go-13': goBoard,
    'go-19': goBoard
};

// The first load of the boards takes longer than a test may.
beforeAll(async () => {
    await Promise.all(Object.values(replayCourts).map((load) => load()));
}, 60_000);

it.each(Object.keys(courts) as ReplayedGame[])('%s lets each seat play a match from its own side', async (game) => {
    const { colours, untilEnd, turned } = courts[game];
    const moves: RoomMoveList.Move[] = [];
    const showMoves = () => pages.forEach(({ show }) => show({ moves: [...moves] }));
    const mount = (seat: number) =>
        mountSeat({
            game,
            seat,
            play(value) {
                moves.push({ number: moves.length + 1, seat, acceptedAtEpochMs: 1, value });
            }
        });
    const pages = [await mount(1), await mount(2)];

    pages.forEach(({ show }) => show({ ownMove: 'sending' }));
    const [near, far] = pages.map(({ page }) => toPlaces(page, turned));
    expect(far).toEqual(near.toReversed());
    for (const [index, { page }] of pages.entries()) {
        expect(page.querySelector('.table')?.getAttribute('data-game')).toBe(game);
        expect(page.textContent).toContain('You play ' + colours[index]);
        expect(toBoard(page).textContent).toContain(untilEnd ?? '');
    }

    showMoves();
    const choose = createChooser(7);
    while (moves.length < turnsToPlay) {
        const onTurn = pages.filter(({ page }) => toStatus(page) === 'Your turn');
        expect(onTurn).toHaveLength(1);
        const played = moves.length;
        for (let presses = 0; moves.length === played && presses < mostPressesForATurn; presses++) {
            press(choose(toEnabledButtons(toBoard(onTurn[0].page))));
        }
        expect(moves.length).toBe(played + 1);
        showMoves();
        // The list of moves shows only what the rules took.
        expect(pages.map(({ page }) => page.querySelectorAll('ol[aria-label="Moves"] li').length)).toEqual([played + 1, played + 1]);
    }

    for (const label of ['Resign', 'Confirm resignation']) {
        press(toEnabledButtons(pages[1].page).find(({ textContent }) => textContent === label)!);
    }
    showMoves();
    expect(pages.map(({ page }) => toStatus(page))).toEqual(['You won', 'You lost']);
    for (const { page } of untilEnd === undefined ? [] : pages) {
        expect(toBoard(page).textContent).not.toContain(untilEnd);
    }
});

async function mountSeat({ game, seat, play }: MountSeat): Promise<SeatPage> {
    // Each call makes a court with its own replay, as on two pages.
    const { CourtTable } = await replayCourts[game]();
    const page = document.createElement('div');
    const root = createRoot(page);
    onTestFinished(() => root.unmount());
    const playing: RoomMatchView = {
        status: 'playing',
        isConnected: true,
        hasRead: true,
        error: null,
        isFull: true,
        seat,
        moves: [],
        ownMove: null,
        refusal: null,
        share: null
    };
    return {
        page,
        show: (view) =>
            flushSync(() =>
                root.render(
                    <CourtTable name="Game" view={{ ...playing, ...view }} play={play} reconnect={null} seatEnd={null} />
                )
            )
    };
}

/** What the player sees on the board, from the far left corner to the near right one. */
function toPlaces(page: HTMLElement, selector = 'button[aria-label]') {
    return Array.from(toBoard(page).querySelectorAll<HTMLElement>(selector))
        .map((element) => ({
            name: element.getAttribute('aria-label') ?? element.textContent,
            x: parseFloat(element.style.left),
            y: parseFloat(element.style.top)
        }))
        .sort((a, b) => a.y - b.y || a.x - b.x || 0)
        .map(({ name }) => name);
}

function toBoard(page: HTMLElement) {
    return page.querySelector<HTMLElement>('.play')!;
}

function toStatus(page: HTMLElement) {
    return page.querySelector('[role="status"]')?.textContent;
}

function toEnabledButtons(part: HTMLElement) {
    return Array.from(part.querySelectorAll('button')).filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true');
}

function press(button: HTMLButtonElement) {
    flushSync(() => button.click());
}

/** Presses anything the board offers, and every second time something that the board itself marks as playable. */
function createChooser(seed: number) {
    let random = seed;
    return (buttons: readonly HTMLButtonElement[]) => {
        random = (random * 48271) % 2147483647;
        const marked = buttons.filter((button) => /available$|^Move to/u.test(button.getAttribute('aria-label') ?? ''));
        const offered = marked.length && random % 2 ? marked : buttons;
        return offered[random % offered.length];
    };
}
