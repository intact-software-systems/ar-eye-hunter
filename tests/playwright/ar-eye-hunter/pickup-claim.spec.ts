import { expect, type Page } from '@playwright/test';

import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';
import { COMPACT_GAME_WINDOW, setGameWindow } from '../game-window.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { findInFrame } from './director-frame-capture.ts';
import { dropPickupsBehindFirstSpawn } from './drop-pickups-behind-first-spawn.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';
import { keepPointerFree } from './keep-pointer-free.ts';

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
    'a guest who walks onto a pickup sends an exclusive claim for it and takes its weapon',
    async ({ page: alice, guest: bob }) => {
        roomBrowserTest.setTimeout(300_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        const pickupIntentSends = observePickupIntentSends(bob);
        // Over the arena's own distances a slowly drawn page is a matter of luck: a drop expires after 12 s, and enemies
        // can eliminate the guest on the way.
        await Promise.all([alice, bob].map(dropPickupsBehindFirstSpawn));
        // Only a player who is not the director sends an intent: the director's own is routed in its page.
        await enterDirectedArena(alice, bob);

        const weapon = bob.locator('.arena-details div').filter({ has: bob.getByText('Weapon', { exact: true }) })
            .locator('dd');
        await bob.getByText('Stats', { exact: true }).click();
        await expect(weapon).toHaveText('Pulse Rifle');
        await keepPointerFree(bob);
        // Movement keys act once the canvas, not a control, holds the focus.
        await bob.getByLabel('AR Eye Hunter gameplay canvas').click({ position: { x: 400, y: 200 } });
        // A step covers at most 50 ms however long the frame took, so a slowly drawn page walks slowly.
        await setGameWindow([alice, bob], COMPACT_GAME_WINDOW);
        await expect(async () => {
            // Held keys: pressed anew at each look, because the page forgets them when it reconnects.
            await bob.keyboard.down('ShiftLeft');
            await bob.keyboard.down('KeyS');
            expect(await weapon.innerText(), 'the weapon of the guest who stands where pickups drop')
                .not.toBe('Pulse Rifle');
        }).toPass({ timeout: 200_000 });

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
            const text = toALJsonText(payload.toString());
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
