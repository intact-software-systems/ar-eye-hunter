import { expect, type Page } from '@playwright/test';

import { joinGuestTown, openGuestTown, startGuestRound } from '../../grumpy-town/guest-town.ts';
import { asPlayer } from '../as-player.ts';
import type { GameRoom, GatherRoomInput } from './game-room.ts';

/** A round with less time left is played out, since it could end in the middle of an action. */
const LAST_TURN_SECONDS = 20;
const ROUND_ENDS_WITHIN_MS = 45_000;
/** How far a page has to show the walker from where it stood. */
const STEP = 0.3;

/** The players walk in turn. The first round starts with the first turn, so that no round is spent on waiting. */
export async function gatherGrumpyTown({ pages }: GatherRoomInput): Promise<GameRoom> {
    const [creator, ...friends] = pages;
    const invitation = await asPlayer(1, 'open a town', async () => {
        const link = await openGuestTown(creator);
        await creator.getByRole('button', { name: 'Host match', exact: true }).click();
        return link;
    });
    for (const [index, friend] of friends.entries()) {
        await asPlayer(index + 2, 'join the town', () => joinGuestTown(friend, invitation));
    }
    const heldKeys = pages.map((): 'a' | 'd' => 'a');
    let turn = 0;
    return {
        async prepareTurn() {
            if (turn === 0) {
                await startGuestRound(creator, pages);
            }
            else {
                const last = (turn - 1) % pages.length;
                await pages[last].keyboard.up(heldKeys[last]);
                if (await readSecondsLeft(creator) < LAST_TURN_SECONDS) {
                    await startNextRound(pages);
                }
            }
            const index = turn % pages.length;
            turn++;
            heldKeys[index] = heldKeys[index] === 'a' ? 'd' : 'a';
            const { watchers, place } = await readWalkerView(pages, index);
            const from = await waitUntilStill(watchers.map((watcher) => pages[watcher - 1]), place);
            return {
                player: index + 1,
                watchers,
                act: () => pages[index].keyboard.down(heldKeys[index]),
                readShownAt: {
                    readInPage: (expected) => {
                        const [place, from, step] = expected.split(' ');
                        const shown = Number(document.querySelector<HTMLElement>('#online-game')?.dataset[place]);
                        return Math.abs(shown - Number(from)) >= Number(step) && Date.now();
                    },
                    expected: `${place} ${from} ${STEP}`
                }
            };
        }
    };
}

/** Who can tell where the walker is, and under which name their page states it. */
interface WalkerView {
    readonly watchers: readonly number[];
    readonly place: 'renderPeerX' | 'x';
}

/**
 * A page draws every player but states the place of one other only: the first in the match. All pages state the first
 * player, and the first player's page the second. For anyone else the walker's own page tells: `x` is the place that
 * the player who directs the match confirmed, so it moves only once the walk went to the director and back.
 */
async function readWalkerView(pages: readonly Page[], walker: number): Promise<WalkerView> {
    const colors = await Promise.all(
        pages.map((page) =>
            page.locator('#online-game').evaluate((game: HTMLElement) => ({
                own: game.dataset.playerColor,
                peer: game.dataset.peerColor
            }))
        )
    );
    const followers = colors.flatMap(({ peer }, index) => peer === colors[walker].own ? [index + 1] : []);
    return followers.length > 0
        ? { watchers: followers, place: 'renderPeerX' }
        : { watchers: [walker + 1], place: 'x' };
}

async function readSecondsLeft(page: Page): Promise<number> {
    return Number.parseInt(await page.locator('#round-clock').innerText());
}

async function startNextRound(pages: readonly [Page, ...Page[]]): Promise<void> {
    if (!process.env.PLAY_MACHINE?.startsWith('3/')) {
        await pages[0].context().browser()!.stopTracing().catch(() => undefined);
        await pages[0].context().browser()!.startTracing(undefined, { path: '/tmp/chrome-trace.json', categories: ['gpu', 'viz', 'cc', 'toplevel', 'benchmark', 'angle', 'disabled-by-default-gpu.service', 'disabled-by-default-angle'] });
    }
    console.log('NEXTROUND', Date.now());
    const [director] = pages;
    await director.getByRole('button', { name: 'New round' }).click({ timeout: ROUND_ENDS_WITHIN_MS });
    await startGuestRound(director, pages);
}

/** Every watching page shows the walker in one place, a quarter of a second apart. Answers that place. */
async function waitUntilStill(pages: readonly Page[], place: WalkerView['place']): Promise<number> {
    let last: readonly number[] = [];
    await expect.poll(async () => {
        const positions = await Promise.all(
            pages.map((page) =>
                page.locator('#online-game').evaluate((game: HTMLElement, name) => Number(game.dataset[name]), place)
            )
        );
        const seen = [...last, ...positions];
        const isStill = last.length > 0 && Math.max(...seen) - Math.min(...seen) < STEP / 3;
        last = positions;
        return isStill;
    }, { timeout: 15_000, intervals: [250] }).toBe(true);
    return last[0];
}
