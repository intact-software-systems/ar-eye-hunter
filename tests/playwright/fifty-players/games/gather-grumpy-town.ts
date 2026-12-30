import { expect, type Page } from '@playwright/test';

import { joinGuestTown, openGuestTown, startGuestRound } from '../../grumpy-town/guest-town.ts';
import type { GameRoom, GatherRoomInput } from './game-room.ts';

/** A round with less time left is played out, since it could end in the middle of an action. */
const LAST_TURN_SECONDS = 20;
const ROUND_ENDS_WITHIN_MS = 60_000;
/** How far the town has to show the walker from where it stood. */
const STEP = 0.3;

/** One player walks to and fro, and every other page follows them. */
export async function gatherGrumpyTown({ pages }: GatherRoomInput): Promise<GameRoom> {
    const [creator, ...friends] = pages;
    const invitation = await openGuestTown(creator);
    await creator.getByRole('button', { name: 'Host match', exact: true }).click();
    for (const friend of friends) {
        await joinGuestTown(friend, invitation);
    }
    await startGuestRound(creator, pages);
    let { walker, others } = await readFollowedPlayer(pages);
    let heldKey: 'a' | 'd' = 'a';
    return {
        async prepareTurn() {
            await walker.keyboard.up(heldKey);
            if (await readSecondsLeft(creator) < LAST_TURN_SECONDS) {
                await startNextRound(pages);
                ({ walker, others } = await readFollowedPlayer(pages));
            }
            await waitUntilStill(others);
            heldKey = heldKey === 'a' ? 'd' : 'a';
            const from = await readWalkerPosition(others[0]);
            return {
                others,
                act: () => walker.keyboard.down(heldKey),
                readShownAt: {
                    readInPage: (expected) => {
                        const [from, step] = expected.split(' ').map(Number);
                        const shown = Number(document.querySelector<HTMLElement>('#online-game')?.dataset.renderPeerX);
                        return Math.abs(shown - from) >= step && Date.now();
                    },
                    expected: `${from} ${STEP}`
                }
            };
        }
    };
}

interface FollowedPlayer {
    readonly walker: Page;
    readonly others: readonly Page[];
}

/** A page states the place of one other player only: the first in the match, whom it knows by their colour. */
async function readFollowedPlayer(pages: readonly Page[]): Promise<FollowedPlayer> {
    let followed: FollowedPlayer | undefined;
    await expect.poll(async () => {
        const colors = await Promise.all(
            pages.map((page) =>
                page.locator('#online-game').evaluate((game: HTMLElement) => ({
                    own: game.dataset.playerColor,
                    peer: game.dataset.peerColor
                }))
            )
        );
        const index = colors.findIndex(({ own }) =>
            colors.every(({ peer }, other) => colors[other].own === own || peer === own)
        );
        followed = index < 0 ? undefined : { walker: pages[index], others: pages.toSpliced(index, 1) };
        return followed !== undefined;
    }, { timeout: 15_000 }).toBe(true);
    return followed!;
}

async function readSecondsLeft(page: Page): Promise<number> {
    return Number.parseInt(await page.locator('#round-clock').innerText());
}

async function startNextRound(pages: readonly [Page, ...Page[]]): Promise<void> {
    const [director] = pages;
    await director.getByRole('button', { name: 'New round' }).click({ timeout: ROUND_ENDS_WITHIN_MS });
    await startGuestRound(director, pages);
}

function readWalkerPosition(page: Page): Promise<number> {
    return page.locator('#online-game').evaluate((game: HTMLElement) => Number(game.dataset.renderPeerX));
}

/** Every page shows the walker in one place, a quarter of a second apart. */
async function waitUntilStill(pages: readonly Page[]): Promise<void> {
    let last: readonly number[] = [];
    await expect.poll(async () => {
        const positions = await Promise.all(pages.map(readWalkerPosition));
        const seen = [...last, ...positions];
        const isStill = last.length > 0 && Math.max(...seen) - Math.min(...seen) < STEP / 3;
        last = positions;
        return isStill;
    }, { timeout: 15_000, intervals: [250] }).toBe(true);
}
