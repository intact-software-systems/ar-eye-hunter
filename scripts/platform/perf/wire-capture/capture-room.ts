import { test } from '@playwright/test';

import type { RallarGroupPresencePolicy } from '../../../../packages/shared-web/browser/session/group-presence-policy.ts';
import { openCaptureRoom } from './open-capture-room.ts';
import { writeWireCapture } from './wire-recorder.ts';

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
            const { members: [host, ...guests], roomRef } = await openCaptureRoom(browser, {
                apiBaseUrl: 'http://localhost:18084',
                label: `${scenario.name}-${repeat}`,
                memberCount: scenario.members,
                groupPresence: scenario.groupPresence
            });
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
                recorders: [host, ...guests].map(({ recorder }) => recorder)
            });
        });
    }
}
