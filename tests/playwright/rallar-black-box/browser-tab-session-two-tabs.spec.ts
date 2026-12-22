import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';

import type { AuthSession } from '../../../packages/shared/api/api-config.ts';

type Fixture = typeof import('./browser-tab-session-two-tabs-fixture.ts');

const FIXTURE_URL = `/@fs${path.resolve('tests/playwright/rallar-black-box/browser-tab-session-two-tabs-fixture.ts')}`;

/**
 * A page of the app's origin that loads no app. Importing the fixture also creates the module's own page tab session,
 * which nothing reads or pins, so it holds no session and stops on none; the tests drive the fixture's probe only.
 */
const BARE_PAGE_PATH = '/browser-tab-session-two-tabs.html';

test.describe('a second login in another tab of the origin, in a real browser (D1135)', () => {
    test('stops the open tab at the storage event when another user logs in, and leaves the stored session', async ({ context }) => {
        const [open, other] = await openBareTabs(context);
        const [own, another] = [newSession('user-a'), newSession('user-b')];
        await logIn(open, own);

        await logIn(other, another);

        await expect.poll(async () => await readWatched(open)).toEqual({
            pinnedSessionId: own.sessionId,
            isReplaced: true,
            replacedSessionIds: [own.sessionId]
        });
        expect({
            openReads: await readSessionId(open),
            otherReads: await readSessionId(other),
            stored: await open.evaluate(() => JSON.parse(localStorage.getItem('auth.session') ?? 'null').sessionId)
        }).toEqual({ openReads: undefined, otherReads: another.sessionId, stored: another.sessionId });
    });

    test('moves the open tab to the same user\'s newer session at the storage event, telling nobody', async ({ context }) => {
        const [open, other] = await openBareTabs(context);
        const own = newSession('user-a');
        const newer = { ...newSession('user-a'), clientId: own.clientId };
        await logIn(open, own);

        await logIn(other, newer);

        await expect.poll(async () => await readWatched(open)).toEqual({
            pinnedSessionId: newer.sessionId,
            isReplaced: false,
            replacedSessionIds: []
        });
        await expect.poll(async () => await readHeld(other, own.sessionId)).toBe(false);
        expect(await readHeld(other, newer.sessionId)).toBe(true);
    });

    test('reads a session as held from another tab until the tab that runs as it closes', async ({ context }) => {
        const [open, other] = await openBareTabs(context);
        const [own, another] = [newSession('user-a'), newSession('user-b')];
        await logIn(open, own);
        await logIn(other, another);

        const heldWhileOpen = await readHeld(other, own.sessionId);
        await open.close();

        expect(heldWhileOpen).toBe(true);
        await expect.poll(async () => await readHeld(other, own.sessionId)).toBe(false);
    });
});

async function openBareTabs(context: BrowserContext): Promise<readonly [Page, Page]> {
    await context.route(
        `**${BARE_PAGE_PATH}`,
        async (route) => await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>tab</title>' })
    );
    const pages = [await context.newPage(), await context.newPage()] as const;
    await Promise.all(pages.map(async (page) => await page.goto(BARE_PAGE_PATH)));
    return pages;
}

function newSession(username: string): AuthSession {
    return {
        clientId: `client-${crypto.randomUUID()}`,
        sessionId: `session-${crypto.randomUUID()}`,
        accessToken: `token-${crypto.randomUUID()}`,
        username,
        expiresAtEpochMs: Date.now() + 3_600_000
    };
}

async function logIn(page: Page, session: AuthSession): Promise<void> {
    await page.evaluate(async ([url, stored]) => {
        const fixture: Fixture = await import(url);
        fixture.logInAsTabSession(stored);
    }, [FIXTURE_URL, session] as const);
}

async function readWatched(page: Page): Promise<ReturnType<Fixture['readWatchedTabSession']>> {
    return await page.evaluate(async (url) => {
        const fixture: Fixture = await import(url);
        return fixture.readWatchedTabSession();
    }, FIXTURE_URL);
}

async function readSessionId(page: Page): Promise<string | undefined> {
    return await page.evaluate(async (url) => {
        const fixture: Fixture = await import(url);
        return fixture.readTabSessionId();
    }, FIXTURE_URL);
}

async function readHeld(page: Page, sessionId: string): Promise<boolean> {
    return await page.evaluate(async ([url, id]) => {
        const fixture: Fixture = await import(url);
        return await fixture.readTabSessionHeld(id);
    }, [FIXTURE_URL, sessionId] as const);
}
