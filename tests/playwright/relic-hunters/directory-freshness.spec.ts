import { expect, test, type Page } from '@playwright/test';

import type { GroupDirectoryEntry } from '../../../packages/shared/api/group-directory/group-directory-types.ts';
import {
    createGroupSnapshot,
    initBrowserTestTransport,
    startRelicBrowserBackend
} from './relic-browser-backend.ts';
import { createRelicSnapshotWithPlayers } from './relic-browser-snapshots.ts';

const DIRECTORY_URL = '**/api/state/apps/rallar-server/workspaces/default/group-directory?*';

test(
    'discovers and removes public rooms automatically, retries failures, and preserves the selected expedition',
    async ({ page }) => {
        await installTimerClock(page);
        await initBrowserTestTransport(page);
        await startRelicBrowserBackend(page, {
            rooms: [createGroupSnapshot({ onlineMemberCount: 2 })],
            relicSnapshot: createRelicSnapshotWithPlayers(2, 'lobby')
        });
        let entries: GroupDirectoryEntry[] = [];
        let unavailable = false;
        await page.route(DIRECTORY_URL, async (route) => {
            if (unavailable) {
                await route.fulfill({ status: 400, json: { error: 'Directory unavailable' } });
            }
            else {
                await route.fulfill({ json: { entries, nextCursor: null } });
            }
        });
        await page.goto('/');
        await page.getByLabel('Username', { exact: true }).fill('alice');
        await page.getByLabel('Password', { exact: true }).fill('test-only-password');
        await page.getByRole('button', { name: 'Enter', exact: true }).click();
        await expect(page.getByText('No public expeditions found.')).toBeVisible();
        // The authenticated session already has presence in this expedition.
        await expect(page.getByRole('button', { name: 'Relic Hunters Expedition', exact: false }))
            .toBeDisabled({ timeout: 30_000 });
        await expect(page.getByRole('region', { name: 'Expedition hosting' }).getByText('room-1', { exact: true }))
            .toBeVisible();
        await expect(page.getByRole('button', { name: '✓ Ready', exact: true })).toBeDisabled();

        entries = [publicExpedition()];
        await page.clock.fastForward(30_000);
        await expect(page.getByRole('button', { name: /New public expedition.*1 player/ })).toBeEnabled();
        await expect(page.getByRole('region', { name: 'Expedition hosting' }).getByText('room-1', { exact: true }))
            .toBeVisible();
        await expect(page.getByRole('button', { name: '✓ Ready', exact: true })).toBeDisabled();
        await expect(page.getByRole('alert')).toHaveCount(0);
        unavailable = true;
        await page.clock.fastForward(30_000);
        await expect(page.getByRole('alert')).toContainText('Previous results are shown.');
        await expect(page.getByRole('button', { name: /New public expedition/ })).toBeVisible();

        unavailable = false;
        await page.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect(page.getByText('Could not refresh public expeditions.', { exact: false })).toHaveCount(0);
        // The next automatic refresh is scheduled when this one ends.
        await expect(page.getByText('Loading public expeditions…')).toHaveCount(0);
        entries = [];
        await page.clock.fastForward(30_000);
        await expect(page.getByRole('button', { name: /New public expedition/ })).toHaveCount(0);
        await expect(page.getByText('No public expeditions found.')).toBeVisible();
        await expect(page.getByRole('region', { name: 'Expedition hosting' }).getByText('room-1', { exact: true }))
            .toBeVisible();
        await expect(page.getByRole('button', { name: '✓ Ready', exact: true })).toBeDisabled();
    }
);

function publicExpedition(): GroupDirectoryEntry {
    return {
        groupRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'new-public-room' },
        displayName: 'Relic Hunters: New public expedition',
        kind: 'room',
        joinMode: 'open',
        playerCount: 1,
        onlinePlayerCount: 1,
        spectatorCount: 0,
        maxSpectators: 16,
        memberCount: 1,
        onlineMemberCount: 1,
        maxMembers: 4,
        isFull: false,
        lifecycleState: 'active',
        peerRttMs: null
    };
}

/**
 * Only timers can be moved ahead; a date moved with them looks like a device that slept, which ends the connection.
 * Cached room snapshots therefore do not expire here; the full-stack private room tests cover that.
 */
async function installTimerClock(page: Page): Promise<void> {
    await page.context().addInitScript(() => {
        const { Date: SystemDate, performance: elapsed } = window;
        const requestFrame = window.requestAnimationFrame.bind(window);
        const cancelFrame = window.cancelAnimationFrame.bind(window);
        document.addEventListener('timer-clock-installed', () => {
            window.Date = SystemDate;
            Object.defineProperty(window, 'performance', { configurable: true, value: elapsed });
            window.requestAnimationFrame = requestFrame;
            window.cancelAnimationFrame = cancelFrame;
        }, { once: true });
    });
    await page.clock.install();
    await page.addInitScript(() => document.dispatchEvent(new Event('timer-clock-installed')));
}
