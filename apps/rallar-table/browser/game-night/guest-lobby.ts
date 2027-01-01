import {
    expect,
    type Locator,
    type Page,
    type Request
} from '@playwright/test';

import type { NightGame, nightGames } from '../../src/game-night/round.ts';
import { wonCheckersGame } from '../../tests/checkers/won-checkers-game.ts';
import { play } from '../players.ts';

type TableSetup = 1 | 2 | 'mixed' | 'timed' | 'timed-mixed';

export async function createGameNight(page: Page, setup?: TableSetup, game?: NightGame) {
    await page.goto('/');
    await hostGameNight(page, setup, game);
}

export async function hostGameNight(page: Page, setup: TableSetup = 1, game: NightGame = 'checkers') {
    const host = page.getByRole('button', { name: 'Host Game Night' });
    await expect(host).toBeVisible();
    await host.click();
    await page.getByLabel('Display name').fill('Alex');
    const selector = page.getByRole('combobox', { name: 'Game', exact: true });
    await expect(selector).toHaveValue('checkers');
    if (game !== 'checkers') {
        await selector.selectOption(game);
    }
    if (setup === 'timed' || setup === 'timed-mixed') {
        const name = game === 'battleship' ? '30 seconds per shot' : '30 seconds per turn';
        const timed = page.getByRole('checkbox', { name });
        await expect(timed).toBeVisible();
        await expect(timed).not.toBeChecked();
        await timed.check();
    }
    if (setup !== 1 && setup !== 'timed') {
        const choice = page.getByRole('checkbox', { name: 'Two tables' });
        await expect(choice).toBeVisible();
        await expect(choice).not.toBeChecked();
        await choice.check();
        if (setup === 'mixed' || setup === 'timed-mixed') {
            const computer = page.getByRole('checkbox', { name: 'Computer at Table 2' });
            await expect(computer).not.toBeChecked();
            await computer.check();
        }
    }
    await page.getByRole('button', { name: /^Create/ }).click();
}

export async function copyInvitation(page: Page, kind: 'event' | 'party' = 'event') {
    await page.evaluate(() => {
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                writeText: async (text: string) => {
                    copied = text;
                },
                readText: async () => copied
            }
        });
    });
    await page.getByRole('button', { name: 'Copy link' }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const url = new URL(link);
    expect(url.origin === new URL(page.url()).origin && url.pathname === '/' && url.search === '').toBe(true);
    expect(url.hash.startsWith('#rallar-' + kind + '?')).toBe(true);
    const fields = new URLSearchParams(url.hash.split('?')[1]);
    expect(fields.size === 4 && ['applicationId', 'groupId', 'invite', 'workspaceId'].every((key) => fields.has(key)))
        .toBe(true);
    return link;
}

export async function openInvitation(page: Page, link: string) {
    await page.goto('about:blank');
    await page.evaluate((invitation) => location.replace(invitation), link);
    await expect(page.getByRole('main')).toBeVisible();
    expect(new URL(page.url()).hash === '').toBe(true);
}

export async function join(page: Page, name: string) {
    await page.getByLabel('Display name').fill(name);
    await expect(page.getByLabel('Password')).toBeHidden();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
}

export async function expectVisitor(page: Page, game: typeof nightGames[NightGame] = 'Checkers') {
    await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
    await expect(page.getByText('Table 1 · ' + game, { exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Participants' })).toBeHidden();
    await expect(
        page.getByRole('button', { name: /Close Game Night|Copy link|Release|Transfer host|Offer hosting to|Remove / })
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
}

export async function admit(page: Page, link: string, name: string) {
    await openInvitation(page, link);
    await join(page, name);
    await expectVisitor(page);
}

export async function takeSeat(page: Page) {
    await page.getByRole('button', { name: 'Play next' }).click();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

export async function releaseTable(host: Page | Locator) {
    await host.getByRole('button', { name: 'Release table' }).click();
    await host.getByRole('button', { name: 'Confirm release' }).click();
}

/** Continue after Red's opening c3–d4 through the winning capture. */
export async function finishCheckers(red: Page, ivory: Page) {
    for (const [index, path] of wonCheckersGame.slice(1).entries()) {
        await play(index % 2 ? red : ivory, path);
    }
    await expect(red.getByText('You won')).toBeVisible();
    await expect(ivory.getByText('You lost')).toBeVisible();
}

// Replay in the same browser origin. Playwright's API client can print credentials on failure,
// and HTTP/2 pseudo-headers are transport metadata, not application headers.
export async function replayEventRequest(page: Page, request: Request, requestId?: string) {
    const url = requestId === undefined ? request.url() : new URL(requestId, request.url()).href;
    const headers = await request.allHeaders();
    const applicationHeaders = Object.fromEntries(
        Object.entries(headers).filter(([name]) =>
            ['authorization', 'content-type', 'x-client-id', 'x-request-id'].includes(name)
        )
    );
    return page.evaluate(async ({ url, method, headers, body }) => {
        try {
            const response = await fetch(url, { method, headers, body, mode: 'same-origin', redirect: 'error' });
            return response.status;
        }
        catch {
            throw new Error('Game Night replay failed');
        }
    }, { url, method: request.method(), headers: applicationHeaders, body: request.postData() });
}
