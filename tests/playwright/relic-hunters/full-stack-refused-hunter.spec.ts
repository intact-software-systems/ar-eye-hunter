import { expect, type Page } from '@playwright/test';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import {
    RELIC_TYPES,
    toRelicRoomGroupRef,
    type RelicHunterEvent,
    type RelicServerEvent
} from '../../../packages/relic-hunters/mod.ts';
import { MarkedPageFrames, type MarkedPageFrame } from '../marked-page-frames.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import {
    enterUnlistedRoomTogether,
    joinExpedition,
    RELIC_SNAPSHOT_REPAIR_TYPE
} from './relic-browser-room-workflow.ts';

roomBrowserTest(
    'the Relic server tells only the refused hunter\'s account which rule refused the command',
    async ({ page: owner, guest: hunter }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const handed = await MarkedPageFrames.observe(hunter, { marks: [RELIC_TYPES.hunter], withheldMarks: [] });
        const ownerHanded = await MarkedPageFrames.observe(owner, {
            marks: [RELIC_TYPES.hunter, RELIC_TYPES.snapshot],
            withheldMarks: []
        });
        const roomId = await enterUnlistedRoomTogether(owner, hunter);
        await joinExpedition(hunter);
        await expect(owner.locator('.lobby-party-row')).toHaveCount(1);

        // The hunter's page never learns that the owner emptied the party, so it still offers to begin.
        await handed.withholdEvery([RELIC_TYPES.snapshot, RELIC_SNAPSHOT_REPAIR_TYPE]);
        await hunter.route('**/api/relic/games/**', (route) => route.abort());
        await owner.getByRole('button', { name: 'Reset', exact: true }).click();
        await expect(owner.locator('.lobby-party-row')).toHaveCount(0);
        await hunter.locator('.lobby-begin-btn').click();

        await expect(hunter.locator('.error-panel')).toHaveText('Join the expedition before sending game commands.');
        const refusal = (await handed.read()).find(isRefusal);
        const { targets }: ALMessage = JSON.parse(refusal!.text);
        const groupRef = toRelicRoomGroupRef(roomId);
        expect(targets).toEqual({
            mode: 'broadcast',
            scope: 'principal',
            groupRef,
            principalRef: {
                applicationId: groupRef.applicationId,
                workspaceId: groupRef.workspaceId,
                principalId: (await readAuthSession(hunter)).clientId
            }
        });

        // The server publishes the owner's return after the refusal, so a refusal to the owner had its time to come.
        await joinExpedition(owner);
        const { sessionId: ownerSessionId } = await readAuthSession(owner);
        await expect.poll(async () =>
            (await ownerHanded.read()).filter(({ text }) => text.includes(RELIC_TYPES.snapshot))
                .map(toRelicEvent).at(-1)
        ).toMatchObject({ snapshot: { players: [{ playerId: ownerSessionId }] } });
        expect((await ownerHanded.read()).filter(isRefusal)).toEqual([]);
    }
);

function isRefusal(frame: MarkedPageFrame): boolean {
    const event = toRelicEvent(frame);
    return 'kind' in event && event.kind === 'command-refused';
}

function toRelicEvent({ text }: MarkedPageFrame): RelicHunterEvent | RelicServerEvent {
    const message: ALMessage = JSON.parse(text);
    return JSON.parse(message.payload.resource);
}

async function readAuthSession(page: Page): Promise<AuthSession> {
    return JSON.parse(await page.evaluate(() => localStorage.getItem('auth.session') ?? '{}'));
}
