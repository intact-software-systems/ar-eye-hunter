import { expect, test } from '@playwright/test';

test('rapid strokes stay visible and survive a pending finish or undo', async ({ page }) => {
    await page.goto('/');
    await page.locator('#multiplayer').click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 20000 });
    const canvas = page.locator('#drawing');
    const rect = await canvas.boundingBox();
    await page.mouse.move(rect.x + rect.width / 3, rect.y + rect.height / 3);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 3);
    let resume;
    const held = new Promise(resolve => { resume = resolve; });
    await page.route('**/api/crdt/catch-up', async route => {
        await held;
        await route.continue();
    });
    const brushAlpha = () => canvas.evaluate(element => {
        const x = Math.round(element.width * 5 / 12);
        const y = Math.round(element.height / 3);
        return element.getContext('2d').getImageData(x, y, 1, 1).data[3];
    });
    try {
        await page.mouse.up();
        await expect(page.locator('#status')).toContainText(/confirming/i);
        await expect(canvas).toHaveCSS('opacity', '1');
        await expect.poll(brushAlpha).toBeGreaterThan(0);
        await expect(page.locator('#count')).toHaveText('0 shapes');
        await expect(page.locator('#drop')).toBeDisabled();
        await canvas.click({ position: { x: rect.width * .55, y: rect.height * .45 } });
        await expect(page.locator('#status')).toContainText('2 shapes');
        await expect(canvas).toHaveAttribute('aria-busy', 'true');
    } finally {
        resume();
    }
    await expect(page.locator('#count')).toHaveText('2 shapes', { timeout: 20000 });
    await expect(canvas).toHaveCSS('opacity', '0');
    await expect(page.locator('#drop')).toBeEnabled();

    await page.unrouteAll({ behavior: 'wait' });
    const confirmUndo = Promise.withResolvers();
    const undoCommitted = Promise.withResolvers();
    const newStrokeCommitted = Promise.withResolvers();
    await page.route('**/api/crdt/catch-up', async route => {
        const response = await route.fetch();
        const records = (await response.json()).result.page.records;
        for (const record of records) {
            if (record.document.documentType !== 'dropworks-board-v1') continue;
            const entry = record.update.payload.operations[0].value;
            const event = entry.kind === 'accepted' ? entry.event : entry;
            if (event.kind === 'undo') {
                undoCommitted.resolve();
                await confirmUndo.promise;
            }
            if (event.kind === 'finish' && event.packed[0] > 1000) newStrokeCommitted.resolve();
        }
        await route.fulfill({ response });
    });
    try {
        await page.locator('#undo').click();
        await undoCommitted.promise;
        await expect(page.locator('#status')).toHaveText('Confirming undo…');
        await expect(canvas).toHaveAttribute('aria-busy', 'true');
        await canvas.click({ position: { x: rect.width * .75, y: rect.height * .45 } });
        await expect(page.locator('#status')).toHaveText('Confirming your shape…');
    } finally {
        confirmUndo.resolve();
    }
    await newStrokeCommitted.promise;
    await expect(canvas).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('#count')).toHaveText('2 shapes');
});

test('sixteen full-length strokes survive initial activation, freeze, retry and reload', async ({ page }) => {
    test.setTimeout(120000);
    const seeds = new Map();
    page.on('response', async response => {
        if (!response.url().endsWith('/api/crdt/catch-up') || !response.ok()) return;
        const body = await response.json().catch(() => null);
        for (const record of body?.result?.page?.records ?? []) {
            const event = record.update.payload.operations[0]?.value;
            if (event?.kind === 'activate') seeds.set(event.attempt, event.seed);
        }
    });
    await page.goto('/');
    const canvas = page.locator('#drawing');
    const rect = await canvas.boundingBox();
    for (let i = 0; i < 16; i++) {
        const x = rect.x + rect.width * (.635 + i % 4 * .088);
        const y = rect.y + rect.height * (.14 + Math.floor(i / 4) * .12);
        await page.mouse.move(x, y);
        await page.mouse.down();
        // A captured mouse supplies the endpoint events. Dispatch its dense samples
        // synchronously so thousands of separate automation round trips do not time out.
        await canvas.evaluate((element, { x, y, width, height }) => {
            for (let j = 1; j < 169; j++) {
                const row = Math.floor(j / 13);
                const column = row % 2 ? 12 - j % 13 : j % 13;
                element.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1,
                    clientX: x + column * width * .0027,
                    clientY: y + row * height * .003 + j % 2 * height * .008 }));
            }
        }, { x, y, width: rect.width, height: rect.height });
        await page.mouse.up();
        await expect(page.locator('#count')).toHaveText(i === 0 ? '1 shape' : (i + 1) + ' shapes');
    }
    await expect(page.locator('#count')).toHaveText('16 shapes');
    await page.locator('#multiplayer').click();
    await expect(page.locator('#room-status')).toContainText('1/4 players', { timeout: 20000 });
    await expect.poll(() => seeds.get(1)?.map(s => s.packed.length)).toEqual(Array(16).fill(288));
    await page.getByRole('button', { name: 'Ready to drop' }).click();
    await expect(page.locator('#phase')).toHaveText(/Under way|Drop finished/);
    await page.getByRole('button', { name: 'Edit & retry' }).click();
    await expect(page.locator('#phase')).toHaveText('Drawing');
    await expect.poll(() => seeds.get(2)).toEqual(seeds.get(1));
    await page.reload();
    await page.locator('#multiplayer').click();
    await expect(page.locator('#count')).toHaveText('16 shapes', { timeout: 20000 });
    await expect(page.locator('#phase')).toHaveText('Drawing');
});
