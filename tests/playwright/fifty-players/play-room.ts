import { execSync } from 'node:child_process';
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
            const browser = await chromium.launch({ args: CHROMIUM_ARGUMENTS });
            const page = await browser.newPage({
                baseURL: origins[room.game],
                viewport: { width: 1024, height: 700 }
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
    await traceFrames(seats, 1);
    await seats[0].browser.stopTracing().catch((error) => console.log('NOTRACE', String(error)));
    try { for (const l of execSync('python3 -I tests/playwright/fifty-players/sumtrace.py /tmp/chrome-trace.json', { encoding: 'utf8', maxBuffer: 1e8 }).split('\n')) console.log('SUM', l.slice(0, 300)); } catch (error) { console.log('NOSUM', String(error)); }
    for (const { page } of seats) console.log('TRACE', await page.evaluate(() => JSON.stringify((window as any).keyTrace)).catch(String));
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
    await traceFrames(seats, 12);
    for (const { page } of seats) console.log('DIAG', await page.evaluate(() => JSON.stringify({ now: Date.now(), k: (window as any).keyTrace?.slice(-60), d: { ...document.querySelector<HTMLElement>('#online-game')?.dataset }, f: document.activeElement?.outerHTML.slice(0, 120), h: document.hasFocus(), t: document.body.innerText.slice(0, 500) })).catch(String));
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
    console.log('TURN', player, watchers, readShownAt.expected);
    const acted = asPlayer(player, 'act', () => settleWithin(act(), shownWithinMs, 'act'));
    const [, ...shownAt] = await Promise.all([acted, ...shown]);
    return { player, startedAtEpochMs, shownAfterMs: Math.max(...shownAt) - startedAtEpochMs };
}

async function traceFrames(seats: readonly PlayerSeat[], looks: number): Promise<void> {
    for (let look = 0; look < looks; look++) {
        console.log(execSync('top -H -b -n1 -w 160 | sed -n 1,22p', { encoding: 'utf8' }).replace(/^/gm, 'TOP '));
        for (const [seat, { page }] of seats.entries()) console.log('FRAMES', seat + 1, await page.evaluate(() => { const w = window as any; const n = Date.now(); const f = (w.drawnAt ?? []) as number[]; const d = document.querySelector<HTMLElement>('#online-game')?.dataset; return JSON.stringify({ n, lastFrameAgo: n - (f.at(-1) ?? 0), last10s: f.filter((t) => t > n - 10000).length, last30s: f.filter((t) => t > n - 30000).length, tick: d?.tick, x: d?.x, clock: document.querySelector('#round-clock')?.textContent, vis: document.visibilityState, gaps: (w.gaps ?? []).slice(-15), slowFrames: (w.slowFrames ?? []).slice(-6), slowBeats: (w.slowBeats ?? []).slice(-6) }); }).catch(String));
        await new Promise((resolve) => setTimeout(resolve, 5000));
    }
}
