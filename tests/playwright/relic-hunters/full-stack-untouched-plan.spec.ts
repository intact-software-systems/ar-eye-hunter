import { expect, type Locator, type Page } from '@playwright/test';
import { COMPACT_GAME_WINDOW, setGameWindow } from '../game-window.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { joinRelicHuntersWithKeeper, toGroupId } from '../room-player-journey.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

// The page sends the untouched plan at the end of the round's 60 s of server time, so this case waits one whole round.
roomBrowserTest(
    'a hunter who chooses nothing in the round after a move searches, and the party does not wait',
    async ({ page: host, guest }) => {
        roomBrowserTest.setTimeout(180_000);
        await setGameWindow([host, guest], COMPACT_GAME_WINDOW);
        await beginExpedition(host, guest);
        await action(guest, /^Move/).click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        const plan = guest.getByRole('region', { name: 'Round plan', exact: true });
        await expect(plan).toContainText('Round 2', { timeout: 60_000 });

        await expect(action(guest, /^Search/)).toHaveAttribute('aria-pressed', 'true');
        await expect(action(guest, /^Move/)).toHaveAttribute('aria-pressed', 'false');
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await expect(plan).toContainText('Waiting on your plan');

        await Promise.all(
            [host, guest].map((page) =>
                expect(page.getByRole('region', { name: 'Round review', exact: true })).toBeVisible({ timeout: 90_000 })
            )
        );
        const roundTwo = guest.locator('.chronicle-round-group').filter({
            has: guest.getByText('Round 2', { exact: true })
        });
        const searches = roundTwo.locator('.chronicle-entry')
            .filter({ has: guest.locator('.timeline-symbol', { hasText: /[?◆]/ }) });
        for (const label of ['Your Action', 'Party Action']) {
            await expect(searches.filter({ hasText: label })).toHaveCount(1);
        }
    }
);

function action(page: Page, name: RegExp): Locator {
    return page.locator('.action-picker').getByRole('button', { name });
}

async function beginExpedition(host: Page, guest: Page): Promise<void> {
    await registerRelicHunter(host, 'untouched-keeper');
    await host.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(host);
    const roomId = toGroupId(await host.getByLabel('Room link', { exact: true }).inputValue());
    await registerRelicHunter(guest, 'untouched-hunter');
    await guest.getByLabel('Room reference', { exact: true }).fill(roomId);
    await guest.getByRole('button', { name: 'Enter room', exact: true }).click();
    await waitForExpeditionScene(guest);
    await joinRelicHuntersWithKeeper(host, guest);
    await host.locator('.lobby-begin-btn').click();
    await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
}
