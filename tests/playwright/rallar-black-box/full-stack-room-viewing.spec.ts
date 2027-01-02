import { expect, test, type JSHandle, type Page } from '@playwright/test';
import type { RallarRoomViewSender } from '@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts';
import type { RallarRoomViewer } from '@shared-web/browser/rooms/viewing/rallar-room-viewer.ts';
import type { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { readFullStackConfig } from './full-stack-helpers.ts';
import {
    createRoomRef,
    enterRoomAsPlayer,
    inviteGuests,
    plainPageUrl,
    sharedWeb,
    type PageRallar
} from './room-player-page.ts';

interface Game {
    readonly score: string;
    /** Only its player may see it. */
    readonly hand: string;
}

interface PlayerState {
    readonly viewing: RallarRoomViewing;
    readonly sender: RallarRoomViewSender<Game>;
}

const MATCH = 'match-1';
const config = readFullStackConfig();

test.describe('viewing a room from outside', () => {
    test.skip(!config.enabled, config.skipReason);

    test('shows a page without an account what both players agreed to show, until one of them withdraws', async ({ page, browser, baseURL }) => {
        test.setTimeout(120_000);
        const contexts = await Promise.all([browser.newContext({ baseURL }), browser.newContext({ baseURL })]);
        try {
            const room = createRoomRef();
            const ownerRallar = await enterRoomAsPlayer(page, {
                room,
                invitationSecret: null,
                apiBaseUrl: config.apiBaseUrl
            });
            const invitationSecret = await inviteGuests(ownerRallar, room);
            const guestRallar = await enterRoomAsPlayer(
                await contexts[0]!.newPage(),
                { room, invitationSecret, apiBaseUrl: config.apiBaseUrl }
            );
            const [owner, guest] = [await openViewing(ownerRallar, room), await openViewing(guestRallar, room)];
            await show([owner, guest], '0-0');
            await owner.evaluate(({ viewing }, subjectId) => viewing.agree(subjectId), MATCH);
            await expect.poll(() => readAgreement(guest)).toMatchObject({
                agreedCount: 1,
                playerCount: 2,
                open: false
            });
            await guest.evaluate(({ viewing }, subjectId) => viewing.agree(subjectId), MATCH);
            await expect.poll(() => readAgreement(owner)).toMatchObject({ agreedCount: 2, open: true });

            const viewerPage = await contexts[1]!.newPage();
            const { states, requests } = await watch(viewerPage, (await readAgreement(owner))!.viewingId!);
            await expect.poll(() => readLatest(states), { timeout: 20_000 }).toEqual({
                status: 'live',
                view: { score: '0-0' }
            });
            await show([owner, guest], '1-0');
            await expect.poll(() => readLatest(states), { timeout: 2_000 }).toEqual({
                status: 'live',
                view: { score: '1-0' }
            });

            // The page of the player who sends goes silent, and the guest's page takes over.
            await owner.evaluate(({ sender }) => sender.stop());
            await show([guest], '1-1');
            await expect.poll(() => readLatest(states), { timeout: 15_000 }).toEqual({
                status: 'live',
                view: { score: '1-1' }
            });

            await guest.evaluate(({ viewing }) => viewing.withdraw());
            await expect.poll(() => readLatest(states), { timeout: 5_000 }).toEqual({ status: 'ended', view: null });
            expect(await states.evaluate((all) => JSON.stringify(all))).not.toContain('secret');
            expect(requests).toEqual([]);
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    });
});

async function openViewing(rallar: JSHandle<PageRallar>, room: GroupRef): Promise<JSHandle<PlayerState>> {
    return await rallar.evaluateHandle(async (rallar, { room, sharedWeb }) => {
        const { RallarRoomViewing }: typeof import('@shared-web/browser/rooms/viewing/rallar-room-viewing.ts') =
            await import(`${sharedWeb}rooms/viewing/rallar-room-viewing.ts`);
        const { createRoomViewSender }: typeof import('@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts') =
            await import(`${sharedWeb}rooms/viewing/rallar-room-view-sender.ts`);
        const viewing = new RallarRoomViewing(rallar, room);
        await viewing.start();
        const sender = createRoomViewSender<Game>({
            browser: rallar,
            room,
            viewing,
            toView: ({ score }) => ({ score })
        });
        return { viewing, sender };
    }, { room, sharedWeb });
}

async function show(players: readonly JSHandle<PlayerState>[], score: string): Promise<void> {
    await Promise.all(
        players.map((player) =>
            player.evaluate(({ sender }, { score, MATCH }) => sender.show(MATCH, { score, hand: 'secret' }), {
                score,
                MATCH
            })
        )
    );
}

async function readAgreement(player: JSHandle<PlayerState>) {
    return await player.evaluate(({ viewing }) => viewing.getState().view);
}

/** Opens a page that has nothing but the id, and records what it asks the API for besides its one connection. */
async function watch(
    page: Page,
    viewingId: string
): Promise<{ readonly states: JSHandle<RallarRoomViewer.State[]>; readonly requests: string[]; }> {
    const requests: string[] = [];
    page.on('request', (request) => {
        if (request.url().startsWith(`${config.apiBaseUrl}/`)) {
            requests.push(request.url());
        }
    });
    await page.goto(plainPageUrl);
    const states = await page.evaluateHandle(async ({ viewingId, sharedWeb, apiBaseUrl }) => {
        const { configureApiClient }: typeof import('@shared-web/browser/api-client-config.ts') = await import(
            `${sharedWeb}api-client-config.ts`
        );
        const { watchRoomViewing }: typeof import('@shared-web/browser/rooms/viewing/rallar-room-viewer.ts') =
            await import(`${sharedWeb}rooms/viewing/rallar-room-viewer.ts`);
        configureApiClient({ apiBaseUrl });
        const states: RallarRoomViewer.State[] = [];
        watchRoomViewing(viewingId, (state) => void states.push(state));
        return states;
    }, { viewingId, sharedWeb, apiBaseUrl: config.apiBaseUrl });
    return { states, requests };
}

async function readLatest(states: JSHandle<RallarRoomViewer.State[]>): Promise<RallarRoomViewer.State | undefined> {
    return await states.evaluate((all) => all.at(-1));
}
