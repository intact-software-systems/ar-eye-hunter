import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { ModelStatus } from '../../../packages/game-assets/adaptive-models.ts';
import type { RelicCommand, RelicPublicSnapshot } from '../../../packages/relic-hunters/mod.ts';

import {
    createGroupSnapshot,
    initBrowserTestTransport,
    RELIC_ROOM_LINK,
    restoreAuthenticatedSession,
    startRelicBrowserBackend
} from './relic-browser-backend.ts';
import {
    createContinuedStoragePlanningSnapshot,
    createRelicSnapshotWithPlayers,
    createReviewStorageSearchSnapshot
} from './relic-browser-snapshots.ts';
import { readSceneModels } from './relic-scene-observations.ts';

const modelTimeout = { timeout: 15000 };

async function enterVault(
    page: Page,
    relicSnapshot = createRelicSnapshotWithPlayers(2, 'planning'),
    commandSnapshots: readonly RelicPublicSnapshot[] = []
): Promise<RelicCommand[]> {
    const commandBodies: RelicCommand[] = [];
    await initBrowserTestTransport(page);
    await restoreAuthenticatedSession(page);
    await startRelicBrowserBackend(page, {
        rooms: [createGroupSnapshot({ onlineMemberCount: 2 })],
        relicSnapshot,
        commandSnapshots,
        commandBodies
    });
    await page.goto(RELIC_ROOM_LINK);
    await expect(page.locator('canvas.relic-scene')).toHaveAttribute('data-scene-ready', 'true', modelTimeout);
    return commandBodies;
}

async function readHunters(page: Page): Promise<ModelStatus[]> {
    const { placements } = await readSceneModels(page);
    return placements.filter(({ visible, id }) => visible && (id === 'rallar-explorer' || id === 'rallar-scout'));
}

async function waitForVisibleModels(page: Page): Promise<ModelStatus[]> {
    await expect.poll(async () => {
        const { placements } = await readSceneModels(page);
        return placements.filter((model) => model.wanted !== undefined && model.wanted !== model.level);
    }, modelTimeout).toHaveLength(0);
    return (await readSceneModels(page)).placements.filter((model) => model.visible);
}

async function readHunterClips(page: Page): Promise<(string | undefined)[]> {
    return (await readHunters(page)).map((hunter) => hunter.clip);
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 734, height: 343 }]) {
    test('requests only visible model levels on stationary entry at ' + viewport.width, async ({ page }) => {
        await page.setViewportSize(viewport);
        const requests = new Set<string>();
        page.on('request', (request) => {
            if (request.url().endsWith('.glb')) {
                requests.add(request.url());
            }
        });
        await enterVault(page);
        await expect.poll(async () => (await readHunters(page)).map((model) => model.id).sort(), modelTimeout)
            .toEqual(['rallar-explorer', 'rallar-scout']);
        const visible = await waitForVisibleModels(page);
        await page.screenshot({ path: test.info().outputPath('entry.png') });
        expect(requests.size).toBe(new Set(visible.map((model) => model.id + '.' + model.level)).size);
    });
}

test('keeps controls clear of the hunters and switches detail and view in place', async ({ page }) => {
    test.slow();
    const snapshot = createRelicSnapshotWithPlayers(2, 'planning');
    await enterVault(page, { ...snapshot, players: snapshot.players.toReversed() });
    const menu = page.getByRole('navigation', { name: 'Side panel sections' });
    const first = await menu.getByRole('button', { name: 'Rooms' }).boundingBox();
    const last = await menu.getByRole('button', { name: 'Intel' }).boundingBox();
    await expect(menu.getByRole('button', { name: 'AI', exact: true })).toBeVisible();
    await expect(page.locator('#hud-ai')).toHaveCount(1);
    expect(first).not.toBeNull();
    expect(last?.y).toBe(first?.y);
    await expect.poll(() => readHunters(page), modelTimeout).toHaveLength(2);
    expect(await waitForVisibleModels(page)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'atlas-beacon' }),
        expect.objectContaining({ id: 'signal-pillar' })
    ]));
    await page.screenshot({ path: test.info().outputPath('desktop.png') });

    await menu.getByRole('button', { name: 'Collapse panel' }).click();
    await expect(page.getByRole('button', { name: 'Submit Plan' })).toBeHidden();
    await menu.getByRole('button', { name: 'Expand panel' }).click();
    await menu.getByRole('button', { name: 'Plan' }).click();
    await expect(page.getByLabel('Round plan')).toBeVisible();

    const quality = page.getByRole('combobox', { name: 'Model quality' });
    await expect(quality).toHaveValue('auto');
    await quality.selectOption('low');
    await expect.poll(() => readHunters(page), modelTimeout).toMatchObject([{ level: 3 }, { level: 3 }]);
    await page.getByRole('button', { name: 'First-person view' }).click();
    await expect(page.locator('canvas.relic-scene')).toHaveAttribute('data-scene-local-avatar-visible', 'false');
    await expect.poll(async () => (await readHunters(page)).length).toBeLessThan(2);

    await page.setViewportSize({ width: 734, height: 343 });
    await page.getByRole('button', { name: 'Avatar view' }).click();
    await quality.selectOption('ultra');
    await expect.poll(async () => (await readSceneModels(page)).quality).toBe('ultra');
    await expect.poll(() => readHunters(page), modelTimeout).toHaveLength(2);
    await waitForVisibleModels(page);
    await page.screenshot({ path: test.info().outputPath('phone.png') });
    await page.getByRole('button', { name: 'Prime Move' }).click();
    await expect(page.getByLabel('Round plan')).toContainText('Step into an adjacent room');
    await expect(page.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
});

test('focused controls own Enter until focus returns to the vault', async ({ page }) => {
    const commands = await enterVault(page, createRelicSnapshotWithPlayers(2, 'planning', { includeStorage: true }));
    await page.getByRole('button', { name: 'Prime Move' }).click();
    await expect(page.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
    const quality = page.getByRole('combobox', { name: 'Model quality' });
    await quality.press('ArrowRight');
    await quality.press('Enter');
    await page.keyboard.press('Escape');
    await expect(quality).toBeFocused();
    await page.getByRole('button', { name: 'Collapse panel' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Expand panel' })).toBeVisible();
    expect(commands.some((command) => command.kind === 'submit-action')).toBe(false);

    await page.locator('canvas.relic-scene').press('Enter');
    await expect.poll(() => commands.filter((command) => command.kind === 'submit-action')).toEqual([
        expect.objectContaining({ action: { kind: 'move', targetRoomId: 'hallway' } })
    ]);
});

test('a nearby pickup leaves the selected doorway usable on a landscape phone', async ({ page }) => {
    await page.setViewportSize({ width: 734, height: 343 });
    await enterVault(page, {
        ...createRelicSnapshotWithPlayers(2, 'planning'),
        // Sapphire is directly ahead of the entrance spawn.
        relics: [{ id: 'sapphire', name: 'Sapphire', value: 5, roomId: 'entrance' }]
    });
    await page.getByLabel('Castle room map').getByRole('button', { name: 'Hallway' }).click();
    const doorway = page.getByRole('button', { name: /Doorway Move to Hallway/ });
    await doorway.scrollIntoViewIfNeeded();
    const pickup = page.getByRole('button', { name: 'Pick Up', exact: true });
    await page.keyboard.down('w');
    try {
        await expect(pickup).toBeVisible();
    }
    finally {
        await page.keyboard.up('w');
    }
    await doorway.click({ timeout: 3000 });
    await expect(page.getByLabel('Round plan')).toContainText('Step into an adjacent room');
    await expect(pickup).toBeVisible();
});

for (const mode of ['low', 'high', 'offline pillars']) {
    test('keeps the same room move, search and review with ' + mode, async ({ page }) => {
        test.setTimeout(60_000);
        if (mode === 'offline pillars') {
            await page.route('**/signal-pillar.*.glb', (route) => route.fulfill({ status: 503 }));
        }
        const entrance = createRelicSnapshotWithPlayers(1, 'planning', { includeStorage: true });
        const storage = createRelicSnapshotWithPlayers(1, 'planning', {
            includeStorage: true,
            playerRoomId: 'storage'
        });
        const snapshots = [
            entrance,
            storage,
            createReviewStorageSearchSnapshot(),
            createContinuedStoragePlanningSnapshot()
        ]
            .map((snapshot) => ({ ...snapshot, adminPlayerId: 'alice-session' }));
        const commands = await enterVault(page, snapshots[0], snapshots.slice(1));
        if (mode === 'offline pillars') {
            await expect.poll(async () => (await readSceneModels(page)).failures, modelTimeout)
                .toContainEqual(expect.stringMatching(/signal-pillar.*503/));
        }
        else {
            await page.getByRole('combobox', { name: 'Model quality' }).selectOption(mode);
            await expect.poll(async () => (await readSceneModels(page)).quality, modelTimeout).toBe(mode);
            expect(await waitForVisibleModels(page)).toContainEqual(expect.objectContaining({ id: 'signal-pillar' }));
        }
        await page.getByLabel('Castle room map').getByRole('button', { name: 'Storage' }).click();
        await page.getByRole('button', { name: 'Prime Move → Storage' }).click();
        const submit = page.getByRole('button', { name: 'Submit Plan' });
        await submit.click();
        // Only Storage opens onto the Trap Room on this map.
        await expect(page.getByLabel('Round plan').getByRole('button', { name: /Trap Room/ })).toBeVisible();
        await page.getByRole('button', { name: /^Search 2/ }).click();
        await submit.click();
        await expect(page.locator('canvas.relic-scene')).toHaveAttribute('data-review-playback-state', 'playing');
        await expect(page.getByLabel('Turn timeline')).toContainText(
            'Alice searched the crates and marked a false supply trail.'
        );
        await expect.poll(() => commands, modelTimeout).toEqual([
            expect.objectContaining({ kind: 'submit-action', action: { kind: 'move', targetRoomId: 'storage' } }),
            expect.objectContaining({ kind: 'submit-action', action: { kind: 'search' } }),
            expect.objectContaining({ kind: 'continue-review' })
        ]);
        await expect(submit).toBeEnabled();
    });
}

test('keeps a playable turn when every model download fails', async ({ page }) => {
    await page.route('**/*.glb', (route) => route.fulfill({ status: 503 }));
    const commands = await enterVault(page);
    await expect.poll(async () => (await readSceneModels(page)).placements, modelTimeout).toContainEqual(
        expect.objectContaining({ error: expect.stringContaining('503') })
    );
    await page.getByRole('button', { name: 'Prime Move' }).click();
    await page.getByRole('button', { name: 'Submit Plan' }).click();
    await expect.poll(() => commands).toContainEqual(
        expect.objectContaining({ kind: 'submit-action', action: { kind: 'move', targetRoomId: 'hallway' } })
    );
});

test('abandons delayed downloads on logout and starts a fresh expedition on login', async ({ page }) => {
    test.slow();
    const loading = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route('**/*.glb', async (route) => {
        loading.resolve();
        await release.promise;
        await route.continue();
    });
    try {
        await enterVault(page);
        await loading.promise;
        await page.route('**/api/auth/logout/requests/*', (route) => route.fulfill({ json: { loggedOut: true } }));
        await expect(page.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        await page.getByRole('button', { name: 'Logout' }).click();
        await expect(page.getByRole('img', { name: 'Relic Hunters opening scene' })).toBeVisible();
        await expect(page.locator('canvas.relic-scene')).toHaveCount(0);
    }
    finally {
        release.resolve();
    }

    await page.getByLabel('Username', { exact: true }).fill('alice');
    await page.getByLabel('Password', { exact: true }).fill('correct-horse');
    await page.getByRole('button', { name: 'Enter', exact: true }).click();
    await expect(page.locator('canvas.relic-scene')).toHaveAttribute('data-scene-ready', 'true', modelTimeout);
    await expect.poll(() => readHunters(page), modelTimeout).toHaveLength(2);
    await page.keyboard.down('w');
    try {
        await expect.poll(() => readHunterClips(page), modelTimeout).toContainEqual(
            expect.stringMatching(/^(Walk|Run)$/)
        );
    }
    finally {
        await page.keyboard.up('w');
    }
    await expect.poll(() => readHunterClips(page), modelTimeout).toEqual(['Idle', 'Idle']);
});

test('keeps keyboard help closable on landscape phones', async ({ page }) => {
    await page.setViewportSize({ width: 734, height: 343 });
    await initBrowserTestTransport(page);
    await startRelicBrowserBackend(page, { rooms: [] });
    await page.goto('/');
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const close = dialog.getByRole('button', { name: 'Close' });
    await close.scrollIntoViewIfNeeded();
    await expect(close).toBeInViewport({ ratio: 1 });
    await close.click();
    await expect(dialog).toBeHidden();
});

for (const status of ['outside the roster', 'defeated', 'escaped']) {
    test('omits the planning companion link when ' + status, async ({ page }) => {
        const snapshot = createRelicSnapshotWithPlayers(2, 'planning');
        const [alice, bob] = snapshot.players;
        const players = status === 'outside the roster' ? [bob] : [
            { ...alice, defeated: status === 'defeated', escaped: status === 'escaped' },
            bob
        ];
        await initBrowserTestTransport(page);
        await restoreAuthenticatedSession(page);
        await startRelicBrowserBackend(page, {
            rooms: [createGroupSnapshot({ onlineMemberCount: 2 })],
            relicSnapshot: { ...snapshot, players }
        });
        await page.goto(RELIC_ROOM_LINK);
        const menu = page.getByRole('navigation', { name: 'Side panel sections' });
        await expect(menu.getByRole('button', { name: 'Intel' })).toBeVisible();
        await expect(page.locator('#hud-ai')).toHaveCount(0);
        await expect(menu.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
    });
}
