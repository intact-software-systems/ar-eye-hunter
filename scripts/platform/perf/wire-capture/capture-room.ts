import { expect, test, type Browser, type Page } from '@playwright/test';

import type { RallarGroupPresencePolicy } from '../../../../packages/shared-web/browser/session/group-presence-policy.ts';
import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';
import type {} from './room-page/wire-capture-room.ts';
import { WireRecorder, writeWireCapture } from './wire-recorder.ts';

const API = 'http://localhost:18084';
/** Grumpy Town's own policy, so a plain room shows how much of the game's idle traffic the policy alone makes. */
const EVERY_SECOND: RallarGroupPresencePolicy = {
    leaseMs: 11_000,
    renewalIntervalMs: 1_000,
    requestTimeoutMs: 2_000,
    retryMs: 250
};
const SCENARIOS = [
    { name: 'idle-20s-2', members: 2, groupPresence: null, noteIntervalMs: null, windowMs: 80_000 },
    { name: 'idle-20s-4', members: 4, groupPresence: null, noteIntervalMs: null, windowMs: 80_000 },
    { name: 'idle-20s-8', members: 8, groupPresence: null, noteIntervalMs: null, windowMs: 80_000 },
    { name: 'idle-1s-2', members: 2, groupPresence: EVERY_SECOND, noteIntervalMs: null, windowMs: 30_000 },
    { name: 'idle-1s-4', members: 4, groupPresence: EVERY_SECOND, noteIntervalMs: null, windowMs: 30_000 },
    { name: 'idle-1s-8', members: 8, groupPresence: EVERY_SECOND, noteIntervalMs: null, windowMs: 30_000 },
    { name: 'notes-2', members: 2, groupPresence: null, noteIntervalMs: 200, windowMs: 40_000 }
] as const;

for (const scenario of SCENARIOS) {
    for (const repeat of [1, 2, 3]) {
        test(`${scenario.name} ${repeat}`, async ({ browser }) => {
            const members = await openMembers(browser, `${scenario.name}-${repeat}`, scenario);
            const [host, ...guests] = members;
            const roomRef = await host.page.evaluate(
                (count) => window.wireCaptureRoom.createRoom(count),
                members.length
            );
            for (const { page } of guests) {
                await page.evaluate((ref: GroupRef) => window.wireCaptureRoom.joinRoom(ref), roomRef);
            }
            for (const { page } of members) {
                await expect.poll(() => page.evaluate(() => window.wireCaptureRoom.readActiveSessionCount()), {
                    timeout: 60_000
                }).toBe(members.length);
            }
            if (scenario.noteIntervalMs !== null) {
                await host.page.evaluate(
                    ([ref, intervalMs]) => window.wireCaptureRoom.sendNotes(ref, intervalMs),
                    [
                        roomRef,
                        scenario.noteIntervalMs
                    ] as const
                );
            }
            await host.page.waitForTimeout(15_000);
            await writeWireCapture({
                scenario: scenario.name,
                repeat,
                windowMs: scenario.windowMs,
                recorders: members.map(({ recorder }) => recorder)
            });
        });
    }
}

async function openMembers(
    browser: Browser,
    label: string,
    scenario: Readonly<{ members: number; groupPresence: RallarGroupPresencePolicy | null; }>
): Promise<{ page: Page; recorder: WireRecorder; }[]> {
    const members: { page: Page; recorder: WireRecorder; }[] = [];
    for (let index = 0; index < scenario.members; index++) {
        const page = await browser.newPage();
        const recorder = new WireRecorder(page, index === 0 ? 'host' : `guest-${index}`);
        await page.goto('http://127.0.0.1:5183/');
        await page.waitForFunction(() => window.wireCaptureRoom !== undefined);
        await page.evaluate((input) => window.wireCaptureRoom.enter(input), {
            apiBaseUrl: API,
            username: `${label}-${index}-${Date.now()}`,
            groupPresence: scenario.groupPresence
        });
        members.push({ page, recorder });
    }
    return members;
}
