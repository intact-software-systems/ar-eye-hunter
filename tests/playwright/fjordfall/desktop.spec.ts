import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { loseGraphicsContext } from './rendering-checks.ts';
import { button, picture, place, worldFile } from './studio-controls.ts';

async function drawBarrier(page: Page, z: number) {
    await button(page, 'Draw').last().click();
    await button(page, 'More tools').click();
    await button(page, 'Rectangle').click();
    const field = page.getByLabel('Drawing canvas');
    const box = await field.boundingBox();
    if (!box) {
        throw new Error('Drawing area missing');
    }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 90, y - 50);
    await page.mouse.down();
    await page.mouse.move(x + 90, y + 50, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Make 3D').click();
    await button(page, 'Cancel preview').click();
    await button(page, 'Place in world').click();
    await button(page, 'More tools').click();
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByRole('spinbutton', { name: 'Z' }).fill(String(z));
    await button(page, 'Place').click();
}
test('a touch rule opens another object and lets the fish through a closed gate', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await drawBarrier(page, 4);
    // Entering immediately would start beside the new barrier, away from the driver.
    await button(page, 'Build tools').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await drawBarrier(page, 6);
    await button(page, 'Build tools').click();
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByText('Properties', { exact: true }).click();
    await page.getByLabel('Solid').uncheck();
    await button(page, 'Abilities').click();
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Touch begins');
    await page.getByLabel('Then').selectOption('Open');
    await button(page, 'Which object · Creation 3').click();
    await page.getByLabel('Find target').fill('Creation 2');
    await page.locator('.targets').getByRole('button', { name: 'Creation 2' }).click();
    await button(page, 'Confirm · Creation 2').click();
    await button(page, 'Save rule').click();
    await expect(page.getByText('When I touch this creation, open Creation 2.')).toBeVisible();
    await picture(page, 'gate-rule');
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await page.keyboard.down('w');
    await expect(page.getByText('29 km/h', { exact: true })).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await picture(page, 'passed');
});

async function holdWorldWrite() {
    const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open('fjordfall');
        request.onsuccess = () => resolve(request.result);
    });
    const store = db.transaction(Array.from(db.objectStoreNames), 'readwrite').objectStore(db.objectStoreNames[0]);
    let released = false;
    document.addEventListener('release-write', () => {
        released = true;
    }, { once: true });
    const hold = () => {
        if (released) {
            db.close();
        }
        else {
            store.count().onsuccess = hold;
        }
    };
    hold();
}

test('a save finishing during the next stroke preserves both gestures', async ({ page }) => {
    await page.goto('/#studio');
    const field = page.getByLabel('Drawing canvas');
    const box = (await field.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.evaluate(holdWorldWrite);
    await page.mouse.click(x - 80, y - 80);
    await expect(button(page, 'Saving')).toBeVisible();
    await page.mouse.move(x - 80, y + 80);
    await page.mouse.down();
    await page.mouse.move(x, y + 80);
    await page.evaluate(() => document.dispatchEvent(new Event('release-write')));
    await expect(button(page, 'Saved')).toBeVisible();
    await page.mouse.move(x + 80, y + 80);
    await page.mouse.up();
    const { world } = await worldFile(page);
    expect(world.sketch.grid.filter(Boolean).length).toBeGreaterThan(10);
});

test('cancelled drag and graphics recovery preserve the document', async ({ page }) => {
    await page.goto('/#studio');
    const board = page.getByLabel('Drawing canvas');
    const box = (await board.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await board.dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    const canvas = page.getByLabel('Fjordfall landscape');
    await canvas.evaluate(loseGraphicsContext);
    await expect(button(page, 'Retry graphics')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await expect(button(page, 'Retry graphics')).toBeHidden();
    await button(page, 'Shape').click();
    await button(page, 'Remove').click();
    await canvas.click();
    await page.getByText('Advanced', { exact: true }).click();
    await expect(button(page, 'Reset blocks')).toBeAttached();
});

test('seated lights show the chosen colour and respect reduced motion', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Shape').click();
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByText('Properties', { exact: true }).click();
    await page.getByLabel('Light colour').fill('#22ccee');
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    const status = page.getByRole('status').filter({ hasText: 'Lights on' });
    await button(page, 'Lights').click();
    await expect(status).toHaveCSS('color', 'rgb(34, 204, 238)');
    await expect(status).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.down('w');
    await expect(page.getByText('29 km/h', { exact: true })).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await button(page, 'Lights').click();
    await expect(status).toHaveText('Lights on');
    await expect(status).toHaveCSS('box-shadow', 'none');
});

test('other tabs cannot overwrite newer worlds by switching or editing', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const other = await context.newPage();
    await other.goto('/#studio');
    await button(other, 'Worlds').click();
    await button(other, 'New world').click();
    await expect(button(other, 'Draw mine')).toBeVisible();
    await button(page, 'More tools').click();
    await button(page, 'Clear').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(other, 'Worlds').click();
    await other.getByRole('button', { name: /^Save .*Fjordfall · 0 objects$/, disabled: false }).click();
    await expect(button(other, 'Draw mine')).toBeVisible();
    await button(other, 'Ideas').click();
    await button(other, 'Use starter').click();
    await expect(button(other, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByLabel('Name', { exact: true }).fill('Local edits');
    await page.getByLabel('Name', { exact: true }).blur();
    await button(page, 'Close').click();
    await expect(page.getByRole('alert').filter({ hasText: 'another tab' })).toBeVisible();
    expect((await worldFile(page)).world.name).toBe('Local edits');
    await other.reload();
    await button(other, 'More tools').click();
    await expect(button(other, 'Clear')).toBeVisible();
});

test('deleting a portal destination explains the linked rule and undo restores it', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await drawBarrier(page, 4);
    await button(page, 'Build tools').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Teleport').click();
    await page.getByLabel('Destination').selectOption({ label: 'Creation 2' });
    await button(page, 'Keep ability').click();
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Interact');
    await page.getByLabel('Then').selectOption('Teleport');
    await button(page, 'Save rule').click();
    await expect(button(page, 'Edit rule')).toBeVisible();
    await button(page, 'Creation 2').click();
    await button(page, 'Shape').click();
    let confirmation = '';
    page.once('dialog', async (dialog) => {
        confirmation = dialog.message();
        await dialog.accept();
    });
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Delete').click();
    expect(confirmation).toContain('Creation 1 · Interact');
    await expect(button(page, 'Creation 2')).toHaveCount(0);
    await button(page, 'Undo').click();
    await expect(button(page, 'Creation 2')).toBeVisible();
    await button(page, 'Creation 1').click();
    await button(page, 'Advanced rules · 1').click();
    await expect(button(page, 'Edit rule')).toBeVisible();
});

async function markEmptyWorldUnsupported() {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('fjordfall');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
    const store = transaction.objectStore(db.objectStoreNames[0]);
    const rows = store.getAll();
    const complete = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
    });
    rows.onsuccess = () => {
        for (const row of rows.result) {
            const world = row.value.value.world;
            if (!world.objects.length) {
                world.version = 99;
                store.put(row);
            }
        }
    };
    db.close();
    await complete;
    return rows.result.find((row) => row.value.value.world.version === 99).value.value.world;
}

test('an unsupported local world stays downloadable beside the healthy save', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'New world').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
    const unsupported = await page.evaluate(markEmptyWorldUnsupported);
    await page.reload();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const download = page.waitForEvent('download');
    await button(page, 'Download recovery copy 1').click();
    expect(JSON.parse(await readFile(await (await download).path(), 'utf8'))).toEqual(unsupported);
});

test('a stale drawing tab cannot orphan a newer private draft', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const other = await context.newPage();
    await other.goto('/#studio');
    await button(other, 'More tools').click();
    await expect(button(other, 'Clear')).toBeVisible();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Ferry');
    await name.blur();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(other, 'Clear').click();
    await expect(other.getByRole('alert').filter({ hasText: 'another tab' })).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('Ferry');
});

test('a private workshop link is protected when deleting its destination', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Draw').first().click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await button(page, 'Teleport').click();
    await page.getByLabel('Destination').selectOption({ label: 'Creation 1' });
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Teleport')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Build').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Shape').click();
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Delete').click();
    await expect(page.getByRole('alert')).toContainText(/draft/i);
    await expect(button(page, 'Creation 1')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Create').click();
    await button(page, 'Powers').click();
    await button(page, 'Abilities').click();
    await expect(button(page, 'Teleport')).toHaveAttribute('aria-pressed', 'true');
});

test('reject a mismatched index during an offline install', async ({ page, context }) => {
    let mismatch = false;
    await context.route('**/', async (route) => {
        if (route.request().isNavigationRequest()) {
            await route.continue();
            return;
        }
        mismatch = true;
        await route.fulfill({ status: 200, contentType: 'text/html', body: '<title>different build</title>' });
    });
    await page.goto('/');
    await expect(button(page, 'Start drawing')).toBeVisible();
    await expect.poll(() => mismatch).toBe(true);
    await expect.poll(() => page.evaluate(async () => !(await navigator.serviceWorker.getRegistration()))).toBe(true);
    await button(page, 'Start drawing').click();
    await expect(button(page, 'Draw mine')).toBeVisible();
});
