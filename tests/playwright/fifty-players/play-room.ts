import { chromium, type Browser, type Page } from '@playwright/test';
import { setTimeout as sleep } from 'node:timers/promises';

import type { PlayedGame, PlayerRoom } from './compute-player-rooms.ts';
import type { GameOrigins } from './game-origins.ts';
import type { GameRoom, GameTurn, GatherRoom } from './games/game-room.ts';
import { gatherDropworks } from './games/gather-dropworks.ts';
import { gatherFjordfall } from './games/gather-fjordfall.ts';
import { gatherGrumpyTown } from './games/gather-grumpy-town.ts';
import { gatherRallarTable } from './games/gather-rallar-table.ts';
import type { PlayedAction, RoomRun } from './machine-run.ts';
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
const PAUSE_BETWEEN_ACTIONS_MS = 1_000;
const CHROMIUM_ARGUMENTS = [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
];

/** A room after its players tried to come into play. */
export interface GatheredRoom {
    readonly room: PlayerRoom;
    readonly browsers: readonly Browser[];
    readonly watches: readonly PageWatch[];
    readonly game: GameRoom | null;
    readonly failure: string | null;
}

export interface GatherOptions {
    readonly origins: GameOrigins;
    readonly accountInvitationCode: string | null;
}

export interface PlayWindow {
    readonly fromEpochMs: number;
    readonly untilEpochMs: number;
    readonly shownWithinMs: number;
}

/** Each player has a browser process of their own, since two drawn games in one browser hold each other up. */
export async function gatherRoom(
    room: PlayerRoom,
    { origins, accountInvitationCode }: GatherOptions
): Promise<GatheredRoom> {
    const browsers: Browser[] = [];
    const watches: PageWatch[] = [];
    try {
        const pages: Page[] = [];
        for (let player = 0; player < room.players; player++) {
            const browser = await chromium.launch({ args: CHROMIUM_ARGUMENTS });
            browsers.push(browser);
            const page = await browser.newPage({
                baseURL: origins[room.game],
                viewport: { width: 1024, height: 700 }
            });
            watches.push(watchPage(page));
            pages.push(page);
        }
        const [first, ...others] = pages;
        const game = await GATHER_BY_GAME[room.game]({ pages: [first, ...others], accountInvitationCode });
        return { room, browsers, watches, game, failure: null };
    }
    catch (error) {
        await pictureLostRoom(room, browsers);
        return { room, browsers, watches, game: null, failure: `while gathering, ${toPublicReason(error as Error)}` };
    }
}

/** Plays one action after another until the window ends or an action is not shown. */
export async function playRoom(
    { room, browsers, watches, game, failure }: GatheredRoom,
    window: PlayWindow
): Promise<RoomRun> {
    const actions: PlayedAction[] = [];
    let lostBecause = failure;
    let untilEpochMs = window.fromEpochMs;
    if (game !== null) {
        watches.forEach((watch) => watch.startPlay());
        try {
            while (Date.now() < window.untilEpochMs) {
                const action = await playTurn(await game.prepareTurn(), window.shownWithinMs);
                actions.push(action);
                untilEpochMs = action.startedAtEpochMs + action.shownAfterMs;
                await sleep(PAUSE_BETWEEN_ACTIONS_MS);
            }
            untilEpochMs = window.untilEpochMs;
        }
        catch (error) {
            await pictureLostRoom(room, browsers);
            lostBecause = `while playing, after ${actions.length} actions, ${toPublicReason(error as Error)}`;
        }
        watches.forEach((watch) => watch.stopPlay());
    }
    const pages = watches.map((watch) => watch.toRecord());
    await Promise.all(browsers.map((browser) => browser.close()));
    const inPlay = game === null
        ? null
        : { fromEpochMs: window.fromEpochMs, untilEpochMs: Math.min(untilEpochMs, window.untilEpochMs) };
    return { ...room, inPlay, actions, pages, failure: lostBecause };
}

async function pictureLostRoom({ roomId }: PlayerRoom, browsers: readonly Browser[]): Promise<void> {
    const pages = browsers.flatMap((browser) => browser.contexts().flatMap((context) => context.pages()));
    // A page that crashed gives no picture, which the reason already tells.
    await Promise.allSettled(
        pages.map((page, index) =>
            page.screenshot({ path: `${LOST_ROOM_PICTURES}/${roomId}-player-${index + 1}.png`, timeout: 10_000 })
        )
    );
}

async function playTurn({ others, act, readShownAt }: GameTurn, shownWithinMs: number): Promise<PlayedAction> {
    // The pages watch on their own before the action starts, so that this process's own work is not in the time.
    const shown = others.map(async (page) => {
        const shownAt = await page.waitForFunction(readShownAt.readInPage, readShownAt.expected, {
            polling: 'raf',
            timeout: shownWithinMs
        });
        return Number(await shownAt.jsonValue());
    });
    const startedAtEpochMs = Date.now();
    const [, ...shownAt] = await Promise.all([act(), ...shown]);
    return { startedAtEpochMs, shownAfterMs: Math.max(...shownAt) - startedAtEpochMs };
}
