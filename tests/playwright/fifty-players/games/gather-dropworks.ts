import { expect, type Page } from '@playwright/test';

import { readBoundingBox } from '../../dropworks/board-browser.ts';
import { joinWorkshop } from '../../dropworks/join-workshop.ts';
import type { GameRoom, GameTurn, GatherRoomInput } from './game-room.ts';

const TURNS_BETWEEN_DROPS = 12;

/** The players take turns to draw a dot and take it back, and now and then all drop the board together. */
export async function gatherDropworks({ pages }: GatherRoomInput): Promise<GameRoom> {
    const [host, ...guests] = pages;
    await host.goto('/');
    await joinWorkshop(host, 'host');
    const invitation = await host.locator('#invite').inputValue();
    for (const guest of guests) {
        await guest.goto(invitation);
        await joinWorkshop(guest, 'guest');
    }
    await expect(host.locator('#room-status')).toContainText(`${pages.length}/4 players`, { timeout: 25_000 });
    // One shape stays on the board, so that it can always be dropped.
    await drawDot(host, 0.3);
    let turn = 0;
    return {
        async prepareTurn() {
            if (turn > 0 && turn % TURNS_BETWEEN_DROPS === 0) {
                await dropTogether(pages);
            }
            const draws = turn % 2 === 0;
            const player = pages[Math.floor(turn / 2) % pages.length];
            turn++;
            for (const page of pages) {
                await expect(page.locator('#count')).toHaveText(toCount(draws ? 1 : 2), { timeout: 15_000 });
            }
            return toDotTurn(pages, player, draws);
        }
    };
}

function toDotTurn(pages: readonly Page[], player: Page, draws: boolean): GameTurn {
    return {
        others: pages.filter((page) => page !== player),
        act: () => draws ? drawDot(player, 0.6) : player.locator('#undo').click(),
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
    for (const page of pages) {
        await expect(page.locator('#outcome')).toBeVisible({ timeout: 60_000 });
    }
    await pages[0].locator('#drop').click();
    for (const page of pages) {
        await expect(page.locator('#phase')).toHaveText('Drawing', { timeout: 15_000 });
    }
}
