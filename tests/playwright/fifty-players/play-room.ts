import { chromium, type Browser, type Page } from '@playwright/test';
import { setTimeout as sleep } from 'node:timers/promises';

import { asPlayer } from './as-player.ts';
import type { PlayedGame, PlayerRoom } from './compute-player-rooms.ts';
import type { GameOrigins } from './game-origins.ts';
import type { GameRoom, GameTurn, GatherRoom } from './games/game-room.ts';
import { gatherDropworks } from './games/gather-dropworks.ts';
import { gatherFjordfall } from './games/gather-fjordfall.ts';
import { gatherGrumpyTown } from './games/gather-grumpy-town.ts';
import { gatherRallarTable } from './games/gather-rallar-table.ts';
import type { PlayedAction, PlayPlan, RoomRun } from './machine-run.ts';
import { settleWithin } from './settle-within.ts';
import { toPublicReason } from './to-public-reason.ts';
import { watchPage, type PageWatch } from './watch-page.ts';

const GATHER_BY_GAME: Readonly<Record<PlayedGame, GatherRoom>> = {
    'grumpy-town': gatherGrumpyTown,
    dropworks: gatherDropworks,
    'rallar-table': gatherRallarTable,
    fjordfall: gatherFjordfall
};
/** Outside the output folder: a picture can show a room code. */
export const LOST_ROOM_PICTURES = 'tmp/fifty-players-lost';
const GATHERED_WITHIN_MS = 6 * 60_000;
const PAUSE_BETWEEN_ACTIONS_MS = 1_000;
const CHROMIUM_ARGUMENTS = [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
];

/**
 * Keeps the emulated graphics card from putting the whole page together too, which left pages of Grumpy Town without a
 * new picture for up to a minute at a new round. For this game only: Fjordfall plays several times slower with it.
 */
const GRUMPY_TOWN_ARGUMENTS = [...CHROMIUM_ARGUMENTS, '--disable-gpu-compositing'];

/** One player at their page. */
interface PlayerSeat {
    readonly browser: Browser;
    readonly page: Page;
    readonly watch: PageWatch;
}

/** A room with its first action ready, or lost on the way there. */
export type ReadyRoom =
    & { readonly room: PlayerRoom; readonly seats: readonly PlayerSeat[]; }
    & (
        | { readonly game: GameRoom; readonly firstTurn: GameTurn; readonly failure: null; }
        | { readonly failure: string; }
    );

/** A room whose players are seated, or that was lost on the way there. */
export type GatheredRoom =
    & { readonly room: PlayerRoom; readonly seats: readonly PlayerSeat[]; }
    & ({ readonly game: GameRoom; readonly failure: null; } | { readonly failure: string; });

export interface GatherOptions {
    readonly origins: GameOrigins;
    readonly accountInvitationCode: string | null;
}

export interface PlayWindow {
    readonly fromEpochMs: number;
    readonly untilEpochMs: number;
}

/** Each player has a browser process of their own, since two drawn games in one browser hold each other up. */
export async function gatherRoom(
    room: PlayerRoom,
    { origins, accountInvitationCode }: GatherOptions
): Promise<GatheredRoom> {
    const seats: PlayerSeat[] = [];
    try {
        for (let player = 0; player < room.players; player++) {
            const browser = await chromium.launch({
                args: room.game === 'grumpy-town' ? GRUMPY_TOWN_ARGUMENTS : CHROMIUM_ARGUMENTS
            });
            const page = await browser.newPage({
                baseURL: origins[room.game],
                viewport: { width: 1024, height: 700 }
            });
            await page.addInitScript(() => {
                const w = window as any;
                w.drawnAt = [];
                const beat = (): void => {
                    w.drawnAt.push(Date.now());
                    if (w.drawnAt.length > 3000) {
                        w.drawnAt.splice(0, 1500);
                    }
                    requestAnimationFrame(beat);
                };
                requestAnimationFrame(beat);
            });
            seats.push({ browser, page, watch: watchPage(page) });
        }
        const [first, ...others] = seats.map(({ page }) => page);
        const gathering = GATHER_BY_GAME[room.game]({ pages: [first, ...others], accountInvitationCode });
        const game = await settleWithin(gathering, GATHERED_WITHIN_MS, 'gather');
        return { room, seats, game, failure: null };
    }
    catch (error) {
        await pictureLostRoom(room, seats);
        return { room, seats, failure: `while gathering, ${toPublicReason(error as Error)}` };
    }
}

export async function prepareFirstTurn(gathered: GatheredRoom, { longestPauseMs }: PlayPlan): Promise<ReadyRoom> {
    if (gathered.failure !== null) {
        return gathered;
    }
    const { room, seats, game } = gathered;
    try {
        const firstTurn = await settleWithin(game.prepareTurn(), longestPauseMs, 'prepare the first action');
        return { ...gathered, firstTurn };
    }
    catch (error) {
        await pictureLostRoom(room, seats);
        return { room, seats, failure: `before play, ${toPublicReason(error as Error)}` };
    }
}

/** Plays one action after another until the window ends or an action is not shown. */
export async function playRoom(ready: ReadyRoom, window: PlayWindow, plan: PlayPlan): Promise<RoomRun> {
    if (ready.failure !== null) {
        return closeUnplayedRoom(ready, ready.failure);
    }
    const { room, seats, game, firstTurn } = ready;
    const actions: PlayedAction[] = [];
    let { fromEpochMs: untilEpochMs } = window;
    let failure: string | null = null;
    seats.forEach(({ watch }) => watch.startPlay());
    try {
        let turn = firstTurn;
        while (Date.now() < window.untilEpochMs) {
            const action = await playTurn(turn, seats, plan.shownWithinMs);
            actions.push(action);
            untilEpochMs = action.startedAtEpochMs + action.shownAfterMs;
            await sleep(PAUSE_BETWEEN_ACTIONS_MS);
            if (Date.now() >= window.untilEpochMs) {
                break;
            }
            turn = await settleWithin(
                game.prepareTurn(),
                plan.longestPauseMs - PAUSE_BETWEEN_ACTIONS_MS,
                'prepare the next action'
            );
        }
        ({ untilEpochMs } = window);
    }
    catch (error) {
        await pictureLostRoom(room, seats);
        failure = `while playing, after ${actions.length} actions, ${toPublicReason(error as Error)}`;
    }
    seats.forEach(({ watch }) => watch.stopPlay());
    const pages = await closeSeats(seats);
    const inPlay = {
        fromEpochMs: window.fromEpochMs,
        untilEpochMs: Math.min(untilEpochMs, window.untilEpochMs)
    };
    return { ...room, inPlay, actions, pages, failure };
}

/** Ends a room that never came into play. */
export async function closeUnplayedRoom(
    { room, seats }: Pick<ReadyRoom, 'room' | 'seats'>,
    failure: string
): Promise<RoomRun> {
    return { ...room, inPlay: null, actions: [], pages: await closeSeats(seats), failure };
}

async function closeSeats(seats: readonly PlayerSeat[]): Promise<RoomRun['pages']> {
    const pages = seats.map(({ watch }) => watch.toRecord());
    await Promise.all(seats.map(({ browser }) => browser.close()));
    return pages;
}

async function pictureLostRoom({ roomId }: PlayerRoom, seats: readonly PlayerSeat[]): Promise<void> {
    // A page that crashed gives no picture, which the reason already tells.
    await Promise.allSettled(
        seats.map(({ page }, index) =>
            page.screenshot({ path: `${LOST_ROOM_PICTURES}/${roomId}-player-${index + 1}.png`, timeout: 10_000 })
        )
    );
}

async function playTurn(
    { player, watchers, act, readShownAt }: GameTurn,
    seats: readonly PlayerSeat[],
    shownWithinMs: number
): Promise<PlayedAction> {
    // The pages watch on their own before the action starts, so that this process's own work is not in the time.
    const shown = watchers.map((watcher) =>
        asPlayer(watcher, `see what player ${player} did`, async () => {
            const shownAt = await seats[watcher - 1].page.waitForFunction(
                readShownAt.readInPage,
                readShownAt.expected,
                { polling: 'raf', timeout: shownWithinMs }
            );
            return Number(await shownAt.jsonValue());
        })
    );
    const startedAtEpochMs = Date.now();
    const acted = asPlayer(player, 'act', () => settleWithin(act(), shownWithinMs, 'act'));
    let shownAt: number[];
    try {
        [, ...shownAt] = await Promise.all([acted, ...shown]) as [unknown, ...number[]];
    }
    catch (error) {
        console.log('LOST', player, readShownAt.expected, String(error).slice(0, 120));
        for (let look = 0; look < 14; look++) {
            if (look === 8) {
                console.log('PRESSAGAIN', player);
                await act();
            }
            await logPages(seats, readShownAt.expected, look);
            await sleep(5000);
        }
        throw error;
    }
    if (Math.random() < .15) {
        await logPages(seats, readShownAt.expected, -1);
    }
    return { player, startedAtEpochMs, shownAfterMs: Math.max(...shownAt) - startedAtEpochMs };
}

async function logPages(seats: readonly PlayerSeat[], expected: string, look: number): Promise<void> {
    for (const [index, { page }] of seats.entries()) {
        console.log(
            'PAGE',
            look,
            index + 1,
            expected,
            await page.evaluate(() => {
                const n = Date.now();
                const f = (window as any).drawnAt as number[];
                const recent = f.filter((t) => t > n - 10000);
                const gaps = recent.slice(1).map((t, i) => t - recent[i]);
                const seat = [...document.querySelectorAll('button')].filter((c) => c.checkVisibility()).map((c) =>
                    c.textContent?.trim()
                ).filter((t) => t && /Drive|Leave|Exit|Seat|Reset|Pause|Resume/.test(t));
                return JSON.stringify({
                    frames10s: recent.length,
                    longest: Math.max(0, ...gaps),
                    ago: n - (f[f.length - 1] ?? 0),
                    canvas: [...document.querySelectorAll('canvas')].map((c) => c.width + 'x' + c.height),
                    seat,
                    text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 200)
                });
            }).catch(String)
        );
    }
}
