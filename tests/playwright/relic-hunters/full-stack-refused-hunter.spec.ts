import { expect, type Page } from '@playwright/test';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { RELIC_TYPES, toRelicRoomGroupRef } from '../../../packages/relic-hunters/mod.ts';
import { MarkedPageFrames } from '../ar-eye-hunter/marked-page-frames.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { enterUnlistedRoomTogether, RELIC_SNAPSHOT_REPAIR_TYPE } from './relic-browser-room-workflow.ts';

roomBrowserTest(
    'the Relic server tells a hunter, by account, which rule refused the command',
    async ({ page: owner, guest: hunter }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const handed = await MarkedPageFrames.observe(hunter, { marks: [RELIC_TYPES.hunter], withheldMarks: [] });
        const roomId = await enterUnlistedRoomTogether(owner, hunter);
        await hunter.getByRole('button', { name: /Join as/ }).click();
        await expect(owner.locator('.lobby-party-row')).toHaveCount(1);
        const begin = hunter.locator('.lobby-begin-btn');
        await expect(begin).toBeEnabled();

        // The hunter's page never learns that the owner emptied the party, so it still offers to begin.
        await handed.withholdEvery([RELIC_TYPES.snapshot, RELIC_SNAPSHOT_REPAIR_TYPE]);
        await hunter.route('**/api/relic/games/**', (route) => route.abort());
        await owner.getByRole('button', { name: 'Reset', exact: true }).click();
        await expect(owner.locator('.lobby-party-row')).toHaveCount(0);
        await begin.click();

        await expect(hunter.locator('.error-panel')).toHaveText('Join the expedition before sending game commands.');
        const [refusal] = await handed.read();
        const { targets }: ALMessage = JSON.parse(refusal!.text);
        const groupRef = toRelicRoomGroupRef(roomId);
        expect(targets).toEqual({
            mode: 'broadcast',
            scope: 'principal',
            groupRef,
            principalRef: {
                applicationId: groupRef.applicationId,
                workspaceId: groupRef.workspaceId,
                principalId: await readPrincipalId(hunter)
            }
        });
    }
);

async function readPrincipalId(page: Page): Promise<string> {
    const session: AuthSession = JSON.parse(await page.evaluate(() => localStorage.getItem('auth.session') ?? '{}'));
    return session.clientId;
}
