import { expect, type Page } from '@playwright/test';

import { share, startPlayer, together } from '../../fjordfall/room-session.ts';
import { button, place } from '../../fjordfall/studio-controls.ts';
import { toAccountAddress, type GameRoom, type GatherRoomInput } from './game-room.ts';

const OFFERED_SEAT = 'Drive Creation 1';

/** The host's creation has one driver's seat, which the last guest takes and leaves again and again. */
export async function gatherFjordfall({ pages, accountInvitationCode }: GatherRoomInput): Promise<GameRoom> {
    const [host] = pages;
    const players = [];
    for (const page of pages) {
        players.push(
            await startPlayer(page, {
                address: toAccountAddress('/#studio', accountInvitationCode),
                loadedWithinMs: 60_000
            })
        );
    }
    await button(host, 'Ideas').click();
    await button(host, 'Use starter').click();
    await place(host);
    await button(host, 'Drive').click();
    await button(host, 'Keep ability').click();
    await expect(button(host, 'Saved')).toBeVisible({ timeout: 15_000 });
    const code = await share(players[0]);
    for (const guest of players.slice(1)) {
        await together(guest, code);
        await expect(button(guest.page, 'Guest · 1')).toBeVisible({ timeout: 25_000 });
    }
    await button(host, 'Enter world').click();
    const driver = pages[pages.length - 1];
    const others = pages.slice(0, -1);
    let turn = 0;
    return {
        async prepareTurn() {
            const takesSeat = turn % 2 === 0;
            if (takesSeat && turn > 0) {
                // The driver leaves the seat facing away from it. The host's reset puts everyone back where they began.
                await expect(button(driver, OFFERED_SEAT)).toBeHidden();
                await button(host, 'Reset').click();
            }
            turn++;
            if (takesSeat) {
                for (const page of [driver, ...others]) {
                    await expect(button(page, OFFERED_SEAT)).toBeVisible({ timeout: 25_000 });
                }
            }
            return {
                others,
                act: () => driver.keyboard.press('e'),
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
