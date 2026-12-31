import { expect, type Locator, type Page } from '@playwright/test';

import { readRoomCode, startPlayer, together, type Player } from '../../fjordfall/room-session.ts';
import { button, place } from '../../fjordfall/studio-controls.ts';
import { openEditorSettings } from '../../fjordfall/worlds-controls.ts';
import { asPlayer } from '../as-player.ts';
import { computeOtherPlayers, toAccountAddress, type GameRoom, type GatherRoomInput } from './game-room.ts';

const OFFERED_SEAT = 'Drive Creation 1';
const SHOWN_WITHIN_MS = 25_000;

/** The host's creation has one driver's seat, which the players take and leave in turn. */
export async function gatherFjordfall({ pages, accountInvitationCode }: GatherRoomInput): Promise<GameRoom> {
    const [host] = pages;
    const address = toAccountAddress('/#studio', accountInvitationCode);
    const players: Player[] = [];
    for (const [index, page] of pages.entries()) {
        players.push(
            await asPlayer(index + 1, 'open the studio', () => startPlayer(page, { address, loadedWithinMs: 60_000 }))
        );
    }
    for (const [index, page] of pages.entries()) {
        await asPlayer(index + 1, 'choose the low graphics quality', () => chooseLowGraphics(page));
    }
    await asPlayer(1, 'place a creation', () => placeCreation(host));
    const code = await asPlayer(1, 'share the world', async () => {
        await together(players[0], '', { openedWithinMs: SHOWN_WITHIN_MS });
        return readRoomCode(host);
    });
    for (const [index, guest] of players.slice(1).entries()) {
        await asPlayer(index + 2, 'join the room', async () => {
            await together(guest, code, { openedWithinMs: SHOWN_WITHIN_MS });
            await expect(button(guest.page, 'Guest · 1')).toBeVisible({ timeout: SHOWN_WITHIN_MS });
        });
    }
    await button(host, 'Enter world').click();
    let turn = 0;
    return {
        async prepareTurn() {
            const takesSeat = turn % 2 === 0;
            if (takesSeat) {
                await offerSeat(pages, turn === 0 ? null : toDriver(turn - 1, pages.length));
            }
            const player = toDriver(turn, pages.length);
            turn++;
            return {
                player,
                watchers: computeOtherPlayers(pages.length, player),
                act: () => pages[player - 1].keyboard.press('e'),
                readShownAt: {
                    readInPage: (expected) => {
                        const [offered, seat] = expected.split(':');
                        const isOffered = [...document.querySelectorAll('button')]
                            .some((candidate) => candidate.textContent?.includes(seat) && candidate.checkVisibility());
                        return isOffered === (offered === 'offered') && Date.now();
                    },
                    expected: `${takesSeat ? 'taken' : 'offered'}:${OFFERED_SEAT}`
                }
            };
        }
    };
}

/**
 * The room goes on only when the host's page draws, and a press between two far apart pictures is lost. The automatic
 * quality stays where it is when a picture takes over a second, as it does on a runner without a graphics card.
 */
async function chooseLowGraphics(page: Page): Promise<void> {
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
}

/** Each player drives for two turns: one to take the seat and one to leave it. */
function toDriver(turn: number, playerCount: number): number {
    return Math.floor(turn / 2) % playerCount + 1;
}

async function placeCreation(host: Page): Promise<void> {
    await button(host, 'Ideas').click();
    await button(host, 'Use starter').click();
    await place(host, SHOWN_WITHIN_MS);
    await button(host, 'Drive').click();
    await button(host, 'Keep ability').click();
    await expect(button(host, 'Saved')).toBeVisible({ timeout: SHOWN_WITHIN_MS });
}

/** A driver leaves the seat facing away from it, so the host resets the world, which puts everyone back at the seat. */
async function offerSeat(pages: readonly [Page, ...Page[]], lastDriver: number | null): Promise<void> {
    if (lastDriver !== null) {
        const offer = button(pages[lastDriver - 1], OFFERED_SEAT);
        await expect(offer).toBeHidden({ timeout: SHOWN_WITHIN_MS });
        await button(pages[0], 'Reset').click();
        await expect(offer).toBeVisible({ timeout: SHOWN_WITHIN_MS });
        await seeEveryoneInTheNewRound(pages);
    }
    for (const [index, page] of pages.entries()) {
        await asPlayer(
            index + 1,
            'see the free seat',
            () => expect(button(page, OFFERED_SEAT)).toBeVisible({ timeout: SHOWN_WITHIN_MS })
        );
    }
}

/**
 * The host drops what a guest does in the round before the reset, and a guest's page looks the same in both. A pause of
 * the new round shows on a page only once that page is in it.
 */
async function seeEveryoneInTheNewRound([host, ...guests]: readonly [Page, ...Page[]]): Promise<void> {
    await button(host, 'Pause').click();
    await Promise.all(guests.map((guest) => expect(locatePause(guest)).toBeVisible({ timeout: SHOWN_WITHIN_MS })));
    await button(host, 'Resume').click();
    await Promise.all(guests.map((guest) => expect(locatePause(guest)).toBeHidden({ timeout: SHOWN_WITHIN_MS })));
}

function locatePause(guest: Page): Locator {
    return guest.getByText('Paused by host', { exact: true });
}
