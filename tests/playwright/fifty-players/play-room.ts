import { chromium, type Browser, type Page } from '@playwright/test';
import { setTimeout as sleep } from 'node:timers/promises';

import { asPlayer } from './as-player.ts';
import type { PlayedGame, PlayerRoom } from './compute-player-rooms.ts';
import type { GameOrigins } from './game-origins.ts';
import { SEATED_WITHIN_MS, type GameRoom, type GameTurn, type GatherRoom } from './games/game-room.ts';
import { gatherDropworks } from './games/gather-dropworks.ts';
import { gatherFjordfall } from './games/gather-fjordfall.ts';
import { gatherGrumpyTown } from './games/gather-grumpy-town.ts';
import { gatherRallarTable } from './games/gather-rallar-table.ts';
import type { PlayedAction, PlayPlan, RoomRun } from './machine-run.ts';
import { settleWithin } from './settle-within.ts';
import { toPublicReason } from './to-public-reason.ts';
import { watchPage, type PageWatch } from './watch-page.ts';
import { RoomMessages } from './watch-room-messages.ts';

const GATHER_BY_GAME: Readonly<Record<PlayedGame, GatherRoom>> = {
    'grumpy-town': gatherGrumpyTown,
    dropworks: gatherDropworks,
    'rallar-table': gatherRallarTable,
    fjordfall: gatherFjordfall
};
/** Outside the output folder: a picture can show a room code. */
export const LOST_ROOM_PICTURES = 'tmp/fifty-players-lost';
const GATHERED_WITHIN_MS = 6 * 60_000;
/** Below the longest pause, so that a click that hangs names its player and step before the whole turn runs out. */
const CLICKED_WITHIN_MS = 30_000;
const PAUSE_BETWEEN_ACTIONS_MS = 1_000;
const CHROMIUM_ARGUMENTS = [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
];

const WINDOW = { width: 1024, height: 700 };

/** Smaller, since a runner without a graphics card takes seconds to draw one large picture of Fjordfall. */
const FJORDFALL_WINDOW = { width: 640, height: 480 };

/** One player at their page. */
interface PlayerSeat {
    readonly browser: Browser;
    readonly page: Page;
    readonly watch: PageWatch;
}

interface SeatedRoom {
    readonly room: PlayerRoom;
    readonly messages: RoomMessages;
    readonly seats: readonly PlayerSeat[];
    readonly seatedAfterMs: number | null;
}

/** A room with its first action ready, or lost on the way there. */
export type ReadyRoom =
    & SeatedRoom
    & (
        | { readonly game: GameRoom; readonly firstTurn: GameTurn; readonly failure: null; }
        | { readonly failure: string; }
    );

/** A room whose players are seated, or that was lost on the way there. */
export type GatheredRoom =
    & SeatedRoom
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
    const messages = new RoomMessages();
    const startedAtEpochMs = Date.now();
    try {
        for (let player = 0; player < room.players; player++) {
            const browser = await chromium.launch({ args: CHROMIUM_ARGUMENTS });
            const page = await browser.newPage({
                baseURL: origins[room.game],
                viewport: room.game === 'fjordfall' ? FJORDFALL_WINDOW : WINDOW
            });
            page.setDefaultTimeout(SEATED_WITHIN_MS);
            messages.follow(page);
            seats.push({ browser, page, watch: await watchPage(page) });
        }
        const [first, ...others] = seats.map(({ page }) => page);
        const gathering = GATHER_BY_GAME[room.game]({ pages: [first, ...others], accountInvitationCode });
        const game = await settleWithin(gathering, GATHERED_WITHIN_MS, 'gather');
        const seatedAfterMs = Date.now() - startedAtEpochMs;
        for (const { page, watch } of seats) {
            page.setDefaultTimeout(CLICKED_WITHIN_MS);
            watch.stopGathering();
        }
        messages.pause();
        return { room, messages, seats, game, seatedAfterMs, failure: null };
    }
    catch (error) {
        messages.pause();
        await recordLostRoom(room, seats);
        return {
            room,
            messages,
            seats,
            seatedAfterMs: null,
            failure: `while gathering, ${toPublicReason(error as Error)}`
        };
    }
}

export async function prepareFirstTurn(gathered: GatheredRoom, { longestPauseMs }: PlayPlan): Promise<ReadyRoom> {
    if (gathered.failure !== null) {
        return gathered;
    }
    const { room, messages, seats, seatedAfterMs, game } = gathered;
    try {
        const firstTurn = await settleWithin(game.prepareTurn(), longestPauseMs, 'prepare the first action');
        return { ...gathered, firstTurn };
    }
    catch (error) {
        await recordLostRoom(room, seats);
        return { room, messages, seats, seatedAfterMs, failure: `before play, ${toPublicReason(error as Error)}` };
    }
}

/** Plays one action after another until the window ends or an action is not shown. */
export async function playRoom(ready: ReadyRoom, window: PlayWindow, plan: PlayPlan): Promise<RoomRun> {
    if (ready.failure !== null) {
        return closeUnplayedRoom(ready, ready.failure);
    }
    const { room, messages, seats, seatedAfterMs, game, firstTurn } = ready;
    const actions: PlayedAction[] = [];
    let { fromEpochMs: untilEpochMs } = window;
    let failure: string | null = null;
    seats.forEach(({ watch }) => watch.startPlay());
    messages.startPlay();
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
        await recordLostRoom(room, seats);
        failure = `while playing, after ${actions.length} actions, ${toPublicReason(error as Error)}`;
    }
    seats.forEach(({ watch }) => watch.stopPlay());
    messages.pause();
    const pages = await closeSeats(seats);
    const inPlay = {
        fromEpochMs: window.fromEpochMs,
        untilEpochMs: Math.min(untilEpochMs, window.untilEpochMs)
    };
    return { ...room, messages: messages.toRecord(), seatedAfterMs, inPlay, actions, pages, failure };
}

/** Ends a room that never came into play. */
export async function closeUnplayedRoom(
    { room, messages, seats, seatedAfterMs }: SeatedRoom,
    failure: string
): Promise<RoomRun> {
    const pages = await closeSeats(seats);
    return { ...room, messages: messages.toRecord(), seatedAfterMs, inPlay: null, actions: [], pages, failure };
}

async function closeSeats(seats: readonly PlayerSeat[]): Promise<RoomRun['pages']> {
    const pages = await Promise.all(seats.map(({ watch }) => watch.readRecord()));
    await Promise.all(seats.map(({ browser }) => browser.close()));
    return pages;
}

async function recordLostRoom({ roomId }: PlayerRoom, seats: readonly PlayerSeat[]): Promise<void> {
    await Promise.all(seats.map(({ watch }) => watch.keepPeerLinks()));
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
    const [, ...shownAt] = await Promise.all([acted, ...shown]);
    return { player, startedAtEpochMs, shownAfterMs: Math.max(...shownAt) - startedAtEpochMs };
}
