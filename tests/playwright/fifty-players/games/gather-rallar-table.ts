import { expect, type Page } from '@playwright/test';

import {
    checkersTitle,
    clickSquare,
    createInvitation,
    play,
    register
} from '../../../../apps/rallar-table/browser/players.ts';
import { wonCheckersGame } from '../../../../apps/rallar-table/tests/checkers/won-checkers-game.ts';
import { asPlayer } from '../as-player.ts';
import { SEATED_WITHIN_MS, toAccountAddress, type GameRoom, type GameTurn, type GatherRoomInput } from './game-room.ts';

/** Two friends play the same game of checkers to its end, and again with the sides changed. */
export async function gatherRallarTable(
    { pages, accountInvitationCode }: GatherRoomInput
): Promise<GameRoom> {
    const [host, guest] = pages;
    const { link, code } = await asPlayer(1, 'open a table', () =>
        createInvitation(host, checkersTitle, {
            path: toAccountAddress('/', accountInvitationCode),
            shownWithinMs: SEATED_WITHIN_MS
        }));
    await host.getByRole('button', { name: 'Ready' }).click();
    await asPlayer(2, 'join the table', async () => {
        await guest.goto(toAccountAddress(link, accountInvitationCode));
        await register(guest, SEATED_WITHIN_MS);
        await guest.getByLabel('Join code').fill(code);
        await guest.getByRole('button', { name: 'Join table' }).click();
        await guest.getByRole('button', { name: 'Ready' }).click();
    });
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible({
        timeout: SEATED_WITHIN_MS
    });
    let red = 1;
    let turn = 0;
    return {
        async prepareTurn() {
            if (turn === wonCheckersGame.length) {
                await playAgain(pages[red - 1], pages);
                red = 3 - red;
                turn = 0;
            }
            const path = wonCheckersGame[turn];
            const player = turn % 2 === 0 ? red : 3 - red;
            const page = pages[player - 1];
            await asPlayer(player, 'start a move', () => play(page, path.slice(0, -1)));
            turn++;
            return toMoveTurn({ player, page, square: path[path.length - 1], moves: turn });
        }
    };
}

interface FinalStep {
    readonly player: number;
    readonly page: Page;
    readonly square: string;
    /** The moves on the list once this one is accepted. */
    readonly moves: number;
}

function toMoveTurn({ player, page, square, moves }: FinalStep): GameTurn {
    return {
        player,
        watchers: [3 - player],
        act: () => clickSquare(page, square),
        readShownAt: {
            readInPage: (expected) =>
                document.querySelectorAll('ol[aria-label="Moves"] li').length === Number(expected) && Date.now(),
            expected: String(moves)
        }
    };
}

async function playAgain(winner: Page, pages: readonly Page[]): Promise<void> {
    await expect(winner.getByText('You won')).toBeVisible({ timeout: 15_000 });
    for (const page of pages) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
}
