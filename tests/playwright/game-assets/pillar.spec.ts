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
    await expect.poll(() => requests.length).toBe(1);
    await expect(canvas).toHaveAttribute('data-arena-pillar-count', '0');
    // Let the initial preview settle, then cross the warmup deadline without any input.
    const revision = await canvas.getAttribute('data-arena-snapshot-revision');
    expect(revision).toBeTruthy();
    await page.clock.fastForward(6000);
    const response = page.waitForResponse(model);
    release.resolve();
    const asset = await response;
    expect(asset.ok()).toBe(true);
    expect(new URL(asset.url()).pathname).toMatch(/^\/arena\//);
    await expect(canvas).toHaveAttribute('data-arena-pillar-count', '12');
    expect(await canvas.getAttribute('data-arena-snapshot-revision')).toBe(revision);
    await page.screenshot({ path: testInfo.outputPath('arena.png') });
    expect(requests).toHaveLength(1);

    const body = await asset.body();
    await page.route('**/preview.glb', (route) => route.fulfill({ body, contentType: 'model/gltf-binary' }));
    await page.goto('http://127.0.0.1:5718/');
    const preview = page.getByLabel('Three.js signal pillar');
    await expect(preview).toBeVisible();
    await expect(preview).toHaveAttribute('data-bounds', '-0.675,0,-0.585,0.675,4.8,0.585');
    await preview.screenshot({ path: testInfo.outputPath('three.png') });
});

for (const failure of ['missing', 'corrupt']) {
    test(`a ${failure} model leaves the arena interactive`, async ({ page }, testInfo) => {
        const warnings: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'warning' && message.text().includes('signal-pillar')) {
                warnings.push(message.text());
            }
        });
        await page.route(model, (route) => failure === 'missing' ? route.abort() : route.fulfill({ body: 'corrupt' }));
        await page.goto('./');
        await expect.poll(() => warnings.length).toBe(1);
        const canvas = page.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(canvas).toHaveAttribute('data-arena-pillar-count', '0');
        await page.getByRole('button', { name: 'Audio On' }).click();
        await expect(page.getByRole('button', { name: 'Audio Off' })).toBeVisible();
        await page.keyboard.press('w');
        await expect(canvas).toHaveAttribute('data-arena-runtime-ready', 'true');
        await page.screenshot({ path: testInfo.outputPath('rings.png') });
        expect(warnings).toHaveLength(1);
    });
}
