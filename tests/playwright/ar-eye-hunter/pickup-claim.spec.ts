import { expect, type Page } from '@playwright/test';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';
import { ArenaPickupWalk } from './arena-pickup-walk.ts';
import { findInFrame } from './director-frame-capture.ts';

/** One pickup intent as the WebSocket frame that carried it states it. */
interface PickupIntentSend {
    readonly pickupId: string;
    readonly topicId: string | undefined;
    readonly claimedResourceId: string | undefined;
    readonly ownership: string | undefined;
    readonly ack: string | undefined;
}

interface SentFrame {
    readonly route?: { readonly topicId?: string; readonly resourceId?: string; };
    readonly delivery?: { readonly ownership?: string; readonly ack?: string; };
}

roomBrowserTest(
    'a guest who walks onto a pickup claims it exclusively from the director and takes its weapon',
    async ({ page: alice, guest: bob }) => {
        // The guest crosses up to the whole software-rendered arena on foot before a pickup lies under it.
        roomBrowserTest.setTimeout(300_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const pickupIntentSends = observePickupIntentSends(bob);
        const walk = await ArenaPickupWalk.observe(bob);
        await Promise.all([signInRoomPlayer(alice, 'alice', 'arena'), signInRoomPlayer(bob, 'bob', 'arena')]);
        const aliceOperations = alice.getByRole('region', { name: 'Arena operations', exact: true });
        const bobOperations = bob.getByRole('region', { name: 'Arena operations', exact: true });
        await aliceOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
        await expect(aliceOperations.locator('.room-row.active')).toBeVisible();
        await bobOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(bobOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
        // Only a player who is not the director sends an intent: the director's own is routed in its page.
        await appointArenaDirector(aliceOperations);
        await expect(bobOperations.locator('.match-panel strong')).toHaveText('infinite');

        const weapon = bob.locator('.arena-details div').filter({ has: bob.getByText('Weapon', { exact: true }) })
            .locator('dd');
        await bob.getByText('Stats', { exact: true }).click();
        await expect(weapon).toHaveText('Pulse Rifle');
        // Movement keys act once the canvas, not a control, holds the focus.
        await bob.getByLabel('AR Eye Hunter gameplay canvas').click({ position: { x: 400, y: 200 } });
        await bob.evaluate(() => document.exitPointerLock());
        await walk.walkUntil(async () => await weapon.innerText() !== 'Pulse Rifle', 200_000);

        expect(pickupIntentSends, 'bob took a pickup, so its intent left his page on the WebSocket')
            .not.toEqual([]);
        for (const send of pickupIntentSends) {
            expect(send).toEqual({
                pickupId: send.pickupId,
                topicId: 'room.ar-eye-hunter.director',
                claimedResourceId: send.pickupId,
                ownership: 'exclusive',
                ack: 'group-leader'
            });
        }
    }
);

/** Every pickup intent the page sends over its WebSocket, with the route and delivery its frame states. */
function observePickupIntentSends(page: Page): PickupIntentSend[] {
    const sends: PickupIntentSend[] = [];
    page.on('websocket', (socket) => {
        socket.on('framesent', ({ payload }) => {
            const text = payload.toString();
            const pickupId = findInFrame(
                text,
                (candidate) => typeof candidate['pickupId'] === 'string' ? candidate['pickupId'] : undefined
            );
            if (pickupId === undefined) {
                return;
            }
            const frame: SentFrame = JSON.parse(text);
            sends.push({
                pickupId,
                topicId: frame.route?.topicId,
                claimedResourceId: frame.route?.resourceId,
                ownership: frame.delivery?.ownership,
                ack: frame.delivery?.ack
            });
        });
    });
    return sends;
}
