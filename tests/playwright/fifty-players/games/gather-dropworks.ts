import { expect, type Page } from '@playwright/test';

import { readBoundingBox } from '../../dropworks/board-browser.ts';
import { joinWorkshop } from '../../dropworks/join-workshop.ts';
import { asPlayer } from '../as-player.ts';
import {
    computeOtherPlayers,
    SEATED_WITHIN_MS,
    type GameRoom,
    type GameTurn,
    type GatherRoomInput
} from './game-room.ts';

const TURNS_BETWEEN_DROPS = 12;

/** The players take turns to draw a dot and take it back, and now and then all drop the board together. */
export async function gatherDropworks({ pages }: GatherRoomInput): Promise<GameRoom> {
    const [host, ...guests] = pages;
    await asPlayer(1, 'open the workshop', async () => {
        await host.goto('/');
        await joinWorkshop(host, 'host', SEATED_WITHIN_MS);
    });
    const invitation = await host.locator('#invite').inputValue();
    for (const [index, guest] of guests.entries()) {
        await asPlayer(index + 2, 'join the workshop', async () => {
            await guest.goto(invitation);
            await joinWorkshop(guest, 'guest', SEATED_WITHIN_MS);
        });
    }
    await expect(host.locator('#room-status')).toContainText(`${pages.length}/4 players`, {
        timeout: SEATED_WITHIN_MS
    });
    // One shape stays on the board, so that it can always be dropped.
    await drawDot(host, 0.3);
    let turn = 0;
    return {
        async prepareTurn() {
            if (turn > 0 && turn % TURNS_BETWEEN_DROPS === 0) {
                await dropTogether(pages);
            }
            const draws = turn % 2 === 0;
            const player = Math.floor(turn / 2) % pages.length + 1;
            turn++;
            for (const [index, page] of pages.entries()) {
                await asPlayer(
                    index + 1,
                    'see the board as it was',
                    () => expect(page.locator('#count')).toHaveText(toCount(draws ? 1 : 2), { timeout: 15_000 })
                );
            }
            return toDotTurn(pages, player, draws);
        }
    };
}

function toDotTurn(pages: readonly Page[], player: number, draws: boolean): GameTurn {
    const page = pages[player - 1];
    return {
        player,
        watchers: computeOtherPlayers(pages.length, player),
        act: () => draws ? drawDot(page, 0.6) : page.locator('#undo').click(),
        readShownAt: {
            readInPage: (expected) => document.querySelector('#count')?.textContent === expected && Date.now(),
            expected: toCount(draws ? 2 : 1)
        }
    };
}

function toCount(shapes: number): string {
    return shapes === 1 ? '1 shape' : `${shapes} shapes`;
}

async function drawDot(page: Page, across: number): Promise<void> {
    const board = await readBoundingBox(page.locator('#drawing'));
    await page.mouse.click(board.x + board.width * across, board.y + board.height / 3);
}

async function dropTogether(pages: readonly [Page, ...Page[]]): Promise<void> {
    for (const page of pages) {
        await page.locator('#drop').click();
    }
    for (const [index, page] of pages.entries()) {
        await asPlayer(
            index + 1,
            'see the drop end',
            () => expect(page.locator('#outcome')).toBeVisible({ timeout: 60_000 })
        );
    }
    await pages[0].locator('#drop').click();
    for (const page of pages) {
        await expect(page.locator('#phase')).toHaveText('Drawing', { timeout: 15_000 });
    }
}
