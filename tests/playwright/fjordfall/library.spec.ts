import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';
import { randomUUID } from 'node:crypto';

import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function library(page: Page) {
    await page.goto('/#studio');
    await expect(button(page, 'Draw mine')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
}

async function importVersion(page: Page, file: Parameters<Locator['setInputFiles']>[0]) {
    const picker = page.getByLabel('Import library file');
    // setInputFiles can dispatch change while the library is still loading.
    await expect(picker).toBeEnabled();
    await picker.setInputFiles(file);
}

interface Credentials {
    readonly username: string;
    readonly password: string;
}
async function login(page: Page, { username, password }: Credentials, register: boolean) {
    await button(page, 'Library account').click();
    await page.getByLabel('Account username').fill(username);
    await page.getByLabel('Account password').fill(password);
    await page.getByLabel('New account').setChecked(register);
    await button(page, 'Sign in').click();
    await expect(button(page, 'Sign out')).toBeVisible();
}
test('device only library keeps a folder and restores a revision across reloads', async ({ page }) => {
    const traffic: string[] = [];
    page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/')) {
            traffic.push(request.method());
        }
    });
    await library(page);
    await page.getByLabel('Save in folder').fill('Moon shore');
    await button(page, 'Save world').click();
    await expect(page.getByRole('heading', { name: 'Moon shore' })).toBeVisible();
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions')).toBeVisible();
    await page.getByLabel('Past version').selectOption({ index: 1 });
    await button(page, 'Restore as new version').click();
    await expect(page.getByText('3 versions')).toBeVisible();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await expect(page.getByText('3 versions')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Moon shore' })).toBeVisible();
    const download = page.waitForEvent('download');
    await button(page, 'Export library file').click();
    const file = await (await download).path();
    await importVersion(page, file);
    await expect(button(page, 'Open a copy')).toHaveCount(2);
    await importVersion(page, {
        name: 'bad.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{"version":2,"role":"host"}')
    });
    await expect(page.getByText(/invalid or unsupported/)).toBeVisible();
    await expect(button(page, 'Open a copy')).toHaveCount(2);
    expect(traffic).toEqual([]);
});
test(
    'account opt-in, cross-profile private preview and independent copies @library-api',
    async ({ browser, page }, info) => {
        test.skip(!info.config.configFile?.endsWith('multiplayer.config.ts'), 'Uses authenticated API fixture');
        const password = randomUUID();
        const username = 'fjord' + randomUUID().slice(0, 12);
        await library(page);
        await page.getByLabel('Save in folder').fill('My private maps');
        await button(page, 'Save world').click();
        await login(page, { username, password }, true);
        await expect(page.getByText('Sync is off')).toBeVisible();
        const ownerRead = page.waitForResponse('**/api/crdt/catch-up');
        await button(page, 'Enable sync').click();
        const response = await ownerRead;
        const { document } = response.request().postDataJSON();
        expect(document.scope).toBe('principal');
        expect(document.principalId).toBeTruthy();
        expect(document.principalId).not.toBe(username);
        expect(response.status()).toBe(200);
        await expect(page.getByText('Account is empty')).toBeVisible();
        await page.route('**/api/crdt/catch-up', (route) => route.abort('internetdisconnected'), { times: 1 });
        await button(page, 'Sync this version').click();
        await expect(page.getByText(/Sync interrupted/)).toBeVisible();
        await expect(page.getByRole('heading', { name: 'My private maps' })).toBeVisible();
        await button(page, 'Sync this version').click();
        await expect(page.getByText('Synced', { exact: true })).toBeVisible();
        await button(page, 'Share privately').click();
        const field = page.getByLabel('Your private code');
        await expect(field).toBeVisible();
        const code = await field.inputValue();
        const friend = await browser.newPage();
        try {
            await library(friend);
            await login(friend, { username: 'fjord' + randomUUID().slice(0, 12), password: randomUUID() }, true);
            await button(friend, 'Enable sync').click();
            await expect(friend.getByText('Account is empty')).toBeVisible();
            await friend.getByLabel('Received code').fill(code.split('.')[0] + '.' + 'A'.repeat(43));
            await button(friend, 'Preview copy').click();
            await expect(friend.getByText(/Invalid private code/)).toBeVisible();
            await expect(button(friend, 'Keep a copy')).toHaveCount(0);
            await friend.getByLabel('Received code').fill(code);
            await button(friend, 'Preview copy').click();
            await expect(friend.getByText('My private maps', { exact: true })).toHaveCount(0);
            await button(friend, 'Keep a copy').click();
            await expect(button(friend, 'Open a copy')).toBeVisible();
            await button(friend, 'Sign out').click();
            await login(friend, { username, password }, false);
            await button(friend, 'Enable sync').click();
            await expect(friend.getByText('My private maps', { exact: true })).toBeVisible();
            await button(friend, 'Sign out').click();
            await expect(friend.getByText('My private maps', { exact: true })).toHaveCount(0);
            await button(friend, 'Open a copy').click();
            await expect(friend.getByRole('dialog')).toBeHidden();
            await button(friend, 'Worlds').click();
            await friend.getByLabel('Name', { exact: true }).fill('Remix');
            await friend.getByLabel('Name', { exact: true }).blur();
            await expect(friend.getByLabel('Name', { exact: true })).toHaveValue('Remix');
            await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Fjordfall');
        }
        finally {
            await friend.close();
        }
    }
);

test('keep the layered drawing in My library after placement and reopen a fresh editable copy', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Duplicate layer').click();
    await page.getByRole('combobox', { name: 'Layer depth' }).selectOption('3');
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await page.getByLabel('Object name').fill('Salmon');
    await page.getByLabel('Object name').press('Enter');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Edit creation')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My creations' })).toBeVisible({ timeout: 1800 });
    await button(page, 'Edit a copy').click();
    await expect(page.getByLabel('Object name')).toHaveValue('Salmon');
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await expect(page.getByRole('combobox', { name: 'Layer depth' })).toHaveValue('3');
    await button(page, 'Delete layer').click();
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Update creation').click();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions')).toBeVisible();
});

async function saveDeeperTroutRevision(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Edit creation')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Edit a copy').click();
    await button(page, 'Shape').click();
    await page.getByRole('slider', { name: 'Thickness', exact: true }).press('ArrowRight');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions')).toBeVisible();
}

test('release a revised draft and review the current version without duplicating the design', async ({ page }) => {
    await saveDeeperTroutRevision(page);
    for (
        const action of ['Close', 'Play in world', 'Swim', 'Choose world', 'Archipelago', 'Release fish', 'Edit world']
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await expect(button(page, 'Edit a copy')).toHaveCount(1);
    await button(page, 'Review placements').click();
    const placements = page.getByRole('group', { name: 'Placements in Archipelago' });
    await expect(placements.getByRole('checkbox', { name: /v2 · current/ })).toBeVisible();
});

test('preview a linked update, cancel, apply and detach with undo', async ({ page }) => {
    await saveDeeperTroutRevision(page);
    await button(page, 'Review placements').click({ timeout: 2000 });
    await button(page, 'Select all placements').click();
    await button(page, 'Cancel update').click();
    await button(page, 'Review placements').click();
    await expect(button(page, 'Update selected')).toBeDisabled();
    await page.getByRole('checkbox', { name: /Creation 1/ }).check();
    await button(page, 'Update selected').click();
    await expect(button(page, 'Build')).toHaveAttribute('aria-pressed', 'true');
    const updated = (await worldFile(page)).world.objects[0];
    expect(updated.sketch.depth).toBe(7);
    expect(updated.libraryVersion).toBeTruthy();
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    const original = (await worldFile(page)).world.objects[0];
    expect(original.sketch.depth).toBe(6);
    expect(original.libraryVersion).not.toBe(updated.libraryVersion);
    await button(page, 'Close').click();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await button(page, 'Review placements').click();
    await button(page, 'Select all placements').click();
    await button(page, 'Detach selected').click();
    expect((await worldFile(page)).world.objects[0]).toEqual({ ...original, libraryVersion: undefined });
});

test('review a released fish in My creations after reload', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, action).click();
    }
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My creations' })).toBeVisible();
    await button(page, 'Review placements').click();
    await expect(page.getByRole('group', { name: 'Placements in Archipelago' })).toBeVisible();
    const placement = page.getByRole('checkbox', { name: /v1 · current/ });
    await placement.check();
    await expect(placement).toBeChecked();
    await picture(page, 'release-library');
});

test('retry a failed release without losing the chosen swim settings', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Stay nearby',
            'Choose world',
            'Archipelago'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Release fish')).toBeEnabled();
    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        // Keep the library unavailable until the player sees the error and can retry.
        window.addEventListener('restore-storage', () => {
            indexedDB.open = open;
        }, { once: true });
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall-library') {
                throw new Error('Storage unavailable');
            }
            return open(name, version);
        };
    });
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Release fish').click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    const workshop = page.getByRole('dialog', { name: 'Play in world' });
    await expect(workshop.getByText(/storage/i)).toBeVisible();
    await expect(workshop.getByText(/Archipelago · Stay nearby/)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('restore-storage')));
    await button(page, 'Release fish').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].swim?.mode).toBe('Stay nearby');
    expect(world.objects[0].libraryVersion).toBeTruthy();
});

test('warn about missing rule targets before releasing a swimmer', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const source = {
        ...world.objects[0],
        x: -6,
        rules: [{ id: 'switch', trigger: 'Interact', actions: [{ kind: 'Open', target: 'missing' }] }]
    };
    const entry = {
        format: 1,
        kind: 'Draft',
        id: 'switch',
        parent: '',
        folder: 'Links',
        world: { ...world, sketch: source.sketch, objects: [source] }
    };
    await page.getByText('My library', { exact: true }).click();
    await importVersion(page, {
        name: 'switch.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(entry))
    });
    await page.getByRole('article').filter({ hasText: 'Linked actions' }).getByRole('button', { name: 'Edit a copy' })
        .click();
    for (const action of ['Play in world', 'Swim', 'Choose world', 'Archipelago']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Release fish')).toBeEnabled();
    await expect(page.getByText(/Reconnect missing rule targets/)).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await expect(button(page, 'Edit a copy')).toHaveCount(2);
});
