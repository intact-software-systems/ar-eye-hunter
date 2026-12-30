import { expect, type Page } from '@playwright/test';

import { wonCheckersGame } from '../../../../apps/rallar-table/browser/game-night/won-checkers-game.ts';
import {
    checkersTitle,
    clickSquare,
    createInvitation,
    play,
    register
} from '../../../../apps/rallar-table/browser/players.ts';
import { toAccountAddress, type GameRoom, type GameTurn, type GatherRoomInput } from './game-room.ts';

/** Two friends play the same game of checkers to its end, and again with the sides changed. */
export async function gatherRallarTable(
    { pages, accountInvitationCode }: GatherRoomInput
): Promise<GameRoom> {
    const [host, guest] = pages;
    const { link, code } = await createInvitation(host, checkersTitle, {
        path: toAccountAddress('/', accountInvitationCode)
    });
    await host.getByRole('button', { name: 'Ready' }).click();
    await guest.goto(toAccountAddress(link, accountInvitationCode));
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 20_000 });
    let red = host;
    let ivory = guest;
    let turn = 0;
    return {
        async prepareTurn() {
            if (turn === wonCheckersGame.length) {
                await playAgain(red, ivory);
                [red, ivory] = [ivory, red];
                turn = 0;
            }
            const path = wonCheckersGame[turn];
            const [player, other] = turn % 2 === 0 ? [red, ivory] : [ivory, red];
            await play(player, path.slice(0, -1));
            turn++;
            return toMoveTurn({ player, other, square: path[path.length - 1], moves: turn });
        }
    };
}

interface FinalStep {
    readonly player: Page;
    readonly other: Page;
    readonly square: string;
    /** The moves on the list once this one is accepted. */
    readonly moves: number;
}

function toMoveTurn({ player, other, square, moves }: FinalStep): GameTurn {
    return {
        others: [other],
        act: () => clickSquare(player, square),
        readShownAt: {
            readInPage: (expected) =>
                document.querySelectorAll('ol[aria-label="Moves"] li').length === Number(expected) && Date.now(),
            expected: String(moves)
        }
    };
}

async function playAgain(red: Page, ivory: Page): Promise<void> {
    await expect(red.getByText('You won')).toBeVisible({ timeout: 15_000 });
    for (const page of [red, ivory]) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
}
