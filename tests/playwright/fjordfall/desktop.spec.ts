import { expect, test, type Page } from '@playwright/test';
import { button, picture, place, worldFile } from './studio-controls.ts';
async function drawBarrier(page: Page, z: number) {
    await button(page, 'Draw').last().click();
    await button(page, 'Rectangle').click();
    const field = page.getByLabel('Drawing canvas');
    const box = await field.boundingBox();
    if (!box) {
        throw new Error('Drawing area missing');
    }
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x - 90, y - 50);
    await page.mouse.down();
    await page.mouse.move(x + 90, y + 50, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Make 3D').click();
    await page.getByRole('spinbutton', { name: 'Z' }).fill(String(z));
    await button(page, 'Place').click();
}
test('a touch rule opens another object and lets the fish through a closed gate', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await place(page);
    await button(page, 'Drive preset').click();
    await drawBarrier(page, 4);
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await drawBarrier(page, 6);
    await page.locator('summary').click();
    await page.getByLabel('Solid').uncheck();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption({ label: 'Touch begins' });
    await button(page, 'Target · Self').click();
    await page.getByLabel('Find target').fill('Creation 2');
    await button(page, 'Creation 2 · 2').click();
    await button(page, 'Confirm · Creation 2').click();
    await expect(page.getByText('Touch begins → Toggle open on Creation 2')).toBeVisible();
    await picture(page, 'gate-rule');
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await page.keyboard.down('w');
    await expect(page.getByText('29 km/h', { exact: true })).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await picture(page, 'passed');
});

test('a save finishing during the next stroke preserves both gestures', async ({ page }) => {
    await page.goto('/');
    const field = page.getByLabel('Drawing canvas');
    const box = (await field.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.evaluate(async () => {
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
    });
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
    await page.goto('/');
    const board = page.getByLabel('Drawing canvas');
    const box = (await board.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await board.dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Try the trout').click();
    await place(page);
    const canvas = page.getByLabel('Fjordfall landscape');
    await canvas.evaluate((node: HTMLCanvasElement) => {
        const extension = node.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
        document.addEventListener('recover', () => extension.restoreContext(), { once: true });
        extension.loseContext();
    });
    await expect(button(page, 'Retry graphics')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await expect(button(page, 'Retry graphics')).toBeHidden();
    await button(page, 'Remove').click();
    await canvas.click();
    await expect(button(page, 'Reset blocks')).toBeAttached();
});
