import { expect, type Locator, type Page, type Request } from '@playwright/test';

import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import type { NightGame, nightGames } from '../../src/game-night/round.ts';
import { play } from '../players.ts';

export async function createGameNight(page: Page, tables?: 1 | 2 | 'mixed', game?: NightGame) {
    await page.goto('/');
    await hostGameNight(page, tables, game);
}

export async function hostGameNight(page: Page, tables: 1 | 2 | 'mixed' = 1, game: NightGame = 'checkers') {
    const host = page.getByRole('button', { name: 'Host Game Night' });
    await expect(host).toBeVisible();
    await host.click();
    await page.getByLabel('Display name').fill('Alex');
    const selector = page.getByRole('combobox', { name: 'Game', exact: true });
    await expect(selector).toHaveValue('checkers');
    if (game !== 'checkers') {
        await selector.selectOption(game);
    }
    if (tables !== 1) {
        const choice = page.getByRole('checkbox', { name: 'Two tables' });
        await expect(choice).toBeVisible();
        await expect(choice).not.toBeChecked();
        await choice.check();
        if (tables === 'mixed') {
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

export async function readNextOffer(page: Page): Promise<CourtAlertMessage> {
    const response = await page.waitForResponse(async (response) =>
        response.url().endsWith('/event') && response.ok() && !!(await response.json())?.offer
    );
    const { lobby, offer } = await response.json();
    return {
        type: 'rallar-court-ready',
        lobby,
        offerRevision: offer.offerRevision,
        tag: crypto.randomUUID().replaceAll('-', '')
    };
}

export async function launchAlert(page: Page, message: CourtAlertMessage) {
    const target = new URL('/', page.url());
    target.hash = new URLSearchParams({ courtAlert: JSON.stringify(message) }).toString();
    const returning = await page.context().newPage();
    await page.close();
    await openInvitation(returning, target.href);
    return returning;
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
    const continuation =
        'f6-e5 d4-f6 e7-g5 g3-h4 d8-e7 h4-f6-d8 g7-f6 b2-c3 d6-e5 a3-b4 e5-f4 e3-g5-e7 f8-d6 b4-a5 d6-e5 c1-b2 b6-c5 d8-b6-d4-f6 h6-g5 f6-h4 h8-g7 c3-d4 a7-b6 a5-c7 b8-d6 d2-c3 d6-e5 d4-f6-h8';
    for (const [index, turn] of continuation.split(' ').entries()) {
        await play(index % 2 ? red : ivory, turn.split('-'));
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
