import { expect } from '@playwright/test';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RallarGameAuthorityEnvelope } from '@shared/rallar-game/mod.ts';
import { RELIC_TYPES, type RelicPublicSnapshot } from '../../../packages/relic-hunters/mod.ts';
import { MarkedPageFrames, type MarkedPageFrame } from '../ar-eye-hunter/marked-page-frames.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { enterUnlistedRoomTogether, RELIC_SNAPSHOT_REPAIR_TYPE } from './relic-browser-room-workflow.ts';

roomBrowserTest(
    'a hunter the server\'s snapshots do not reach sees the party a peer repeats over RTC',
    async ({ page: peer, guest: watcher }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const marks = [RELIC_SNAPSHOT_REPAIR_TYPE];
        const handed = await MarkedPageFrames.observe(watcher, { marks, withheldMarks: [] });
        await enterUnlistedRoomTogether(peer, watcher);
        await handed.withholdEvery([RELIC_TYPES.snapshot]);
        await watcher.route('**/api/relic/games/**', (route) => route.abort());
        await expect(watcher.locator('.lobby-party-row')).toHaveCount(0);

        await peer.getByRole('button', { name: /Join as/ }).click();

        await expect(watcher.locator('.lobby-party-row')).toHaveCount(1);
        const repairs = (await handed.read()).filter(({ direction }) => direction === 'received')
            .map(toSnapshotRepair).filter(({ playerIds }) => playerIds.length === 1);
        // A hunter plays as its session, so the joined player is the peer that sent the snapshot.
        expect(repairs[0]).toEqual({
            carrier: 'rtc',
            senderId: repairs[0]?.playerIds[0],
            playerIds: [expect.any(String)]
        });
    }
);

function toSnapshotRepair({ carrier, text }: MarkedPageFrame) {
    const message: ALMessage = JSON.parse(text);
    const envelope: RallarGameAuthorityEnvelope<RelicPublicSnapshot> = JSON.parse(message.payload.resource);
    return {
        carrier,
        senderId: message.id.senderId,
        playerIds: envelope.payload.players.map((player) => player.playerId)
    };
}
