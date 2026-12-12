import { expect, test } from '@playwright/test';

const model = /\/signal-pillar\.[a-f0-9]+\.glb$/;

test('a late pillar reaches the idle arena and renders from the same bytes in Three.js', async ({ page }, testInfo) => {
    await page.clock.install();
    const release = Promise.withResolvers<void>();
    const requests: string[] = [];
    await page.route(model, async (route) => {
        requests.push(route.request().url());
        await release.promise;
        await route.continue();
    });
    await page.goto('./', { waitUntil: 'domcontentloaded' });
    const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
    await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    await expect(canvas).not.toHaveAttribute('data-arena-models', /"signal-pillar"[^}]*"visible":true/);
    // Let the initial preview settle, then cross the warmup deadline without any input.
    const revision = await canvas.getAttribute('data-arena-snapshot-revision');
    expect(revision).toBeTruthy();
    await page.clock.fastForward(6000);
    const response = page.waitForResponse(model);
    release.resolve();
    const asset = await response;
    expect(asset.ok()).toBe(true);
    expect(new URL(asset.url()).pathname).toMatch(/^\/arena\//);
    await expect(canvas).toHaveAttribute('data-arena-models', /"signal-pillar"[^}]*"visible":true/);
    expect(await canvas.getAttribute('data-arena-snapshot-revision')).toBe(revision);
    await page.screenshot({ path: testInfo.outputPath('arena.png') });
    expect(new Set(requests).size).toBe(requests.length);

    const body = await asset.body();
    const name = new URL(asset.url()).pathname.split('/').pop();
    await page.goto('http://127.0.0.1:5718/');
    const preview = page.getByLabel('Three.js model');
    const detail = page.getByLabel('Detail');
    let next = page.waitForResponse(model);
    await page.getByRole('button', { name: 'Signal pillar' }).click();
    let prepared = await next;
    for (let i = 1; !prepared.url().endsWith('/' + name) && i < await detail.getByRole('option').count(); i++) {
        next = page.waitForResponse(model);
        await detail.selectOption({ index: i });
        prepared = await next;
    }
    expect(new URL(prepared.url()).pathname).toBe('/ar-eye-hunter-v1/' + name);
    expect((await prepared.body()).equals(body)).toBe(true);
    await expect(preview).toHaveAttribute('data-bounds', '-0.675,0,-0.585,0.675,4.8,0.585');
    await preview.screenshot({ path: testInfo.outputPath('three.png') });
});

for (const failure of ['missing', 'corrupt']) {
    test(`a ${failure} model leaves the arena interactive`, async ({ page }, testInfo) => {
        const requests: string[] = [];
        await page.route(/\.glb$/, (route) => {
            requests.push(route.request().url());
            return failure === 'missing' ? route.abort() : route.fulfill({ body: 'corrupt' });
        });
        await page.goto('./');
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        for (const name of ['atlas-beacon', 'signal-pillar', 'rallar-explorer']) {
            await expect(canvas).toHaveAttribute('data-arena-models', new RegExp(name + '[^}]*"error"'));
        }
        await expect(canvas).toHaveAttribute('data-arena-shot-sequence', '0');
        await canvas.click();
        await expect.poll(async () => Number(await canvas.getAttribute('data-arena-shot-sequence'))).toBeGreaterThan(0);
        await page.screenshot({ path: testInfo.outputPath('offline.png') });
        expect(new Set(requests).size).toBe(requests.length);
    });
}
