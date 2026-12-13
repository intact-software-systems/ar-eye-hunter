import {
    Document,
    NodeIO,
    type Node
} from '@gltf-transform/core';
import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

import type { LayoutPlacement } from '../../../packages/game-assets/layout.ts';

import type { StudioAsset, StudioLayout } from '../../game-asset-preview/vite.config.ts';

const studio = 'http://127.0.0.1:5718/';

async function openExplorer(page: Page, edit: (document: Document) => void) {
    const io = new NodeIO();
    await page.route(/\/rallar-explorer\..*glb$/, async (route) => {
        const response = await route.fetch();
        const document = await io.readBinary(await response.body());
        edit(document);
        await route.fulfill({ contentType: 'model/gltf-binary', body: Buffer.from(await io.writeBinary(document)) });
    }, { times: 1 });
    await page.goto(studio);
    const model = page.getByLabel('Three.js model');
    await expect(model).toHaveAttribute('data-bounds', /.+/);
    return model;
}

test('sharing a colour image with a linear occlusion map preserves shading', async ({ page }) => {
    const separate = await openExplorer(page, (document) => {
        const material = document.getRoot().listMaterials()[0];
        material.setOcclusionTexture(material.getBaseColorTexture()!.clone());
    });
    const expected = await separate.screenshot();
    const shared = await openExplorer(page, (document) => {
        const material = document.getRoot().listMaterials()[0];
        material.setOcclusionTexture(material.getBaseColorTexture());
    });
    expect((await shared.screenshot()).equals(expected)).toBe(true);
});

test('attachment markers follow the authored joint despite a colliding display name', async ({ page }) => {
    await page.goto(studio);
    await page.getByLabel('Attachments').check();
    const expected = await page.getByLabel('Three.js model').screenshot();
    const model = await openExplorer(page, (document) => {
        document.getRoot().listNodes().find((node) => node.getName() === 'Root')!.setName('GripR');
    });
    await page.getByLabel('Attachments').check();
    expect((await model.screenshot()).equals(expected)).toBe(true);
});

test('a clip with consecutive spaces in its name remains playable', async ({ page }) => {
    await openExplorer(page, (document) => {
        document.getRoot().listAnimations()[0].setName('Idle  Relaxed');
    });
    await expect(page.getByLabel('Animation')).toHaveValue('Idle  Relaxed');
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByLabel('Clip time')).not.toHaveValue('0');
});

test('inspect a moving rig across builds, profiles and detail levels', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(studio);
    await expect(page.getByRole('button', { name: 'Rallar explorer' })).toBeVisible({ timeout: 3000 });
    await page.getByRole('button', { name: 'Rallar explorer' }).click();
    await expect(page.getByText('Used in AR Eye Hunter and Relic Hunters')).toBeVisible();
    await expect(page.getByText('17 joints', { exact: false })).toBeVisible();
    await page.screenshot({ path: info.outputPath('studio.png') });
    await page.getByLabel('Animation').selectOption('Walk');
    await page.getByRole('button', { name: 'Play' }).click();
    const scrub = page.getByLabel('Clip time');
    await expect(scrub).not.toHaveValue('0');
    await scrub.press('Home');
    await scrub.press('PageUp');
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    const position = await scrub.inputValue();
    expect(Number(position)).toBeGreaterThan(0);
    const model = page.getByLabel('Three.js model');
    for (const name of ['Skeleton', 'Attachments', 'Wireframe']) {
        const before = await model.screenshot();
        await page.getByLabel(name).check();
        await expect.poll(async () => !(await model.screenshot()).equals(before)).toBe(true);
    }
    await page.getByLabel('Wireframe').uncheck();
    await page.getByLabel('Quality').selectOption('low');
    await expect(page.getByRole('status').first()).toContainText('LOD 3');
    await expect(scrub).toHaveValue(position);
    await page.getByLabel('Detail').selectOption({ label: 'LOD 1' });
    await expect(page.getByRole('status').first()).toContainText('LOD 1');
    const relic = page.waitForResponse(/\/relic-hunters-v1\/rallar-explorer\..*glb$/);
    await page.getByLabel('Selection').selectOption({ label: 'Relic Hunters' });
    expect((await relic).ok()).toBe(true);
    await expect(scrub).toBeEnabled();
    await expect(scrub).toHaveValue(position);
    await expect(page.getByLabel('Animation')).toHaveValue('Walk');
    await page.getByLabel('Lighting').selectOption('Dusk');
    await page.getByRole('button', { name: 'Normal' }).click();
    await expect(page.getByLabel('Surface')).toHaveValue('Normal');
    await page.screenshot({ path: info.outputPath('rig.png') });
    await page.getByRole('button', { name: 'Atlas beacon' }).click();
    await expect(page.getByLabel('Animation')).toHaveValue('Orbit');
    await expect(page.getByLabel('Skeleton')).toBeDisabled();
    await expect(page.getByLabel('Attachments')).toBeDisabled();
    expect(errors).toEqual([]);
});

test('phone users can orbit, reset, light and inspect a static model', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(studio);
    const model = page.getByLabel('Three.js model');
    await expect(model).toHaveAttribute('data-bounds', /.+/);
    await page.screenshot({ path: info.outputPath('phone.png'), fullPage: true });
    await page.getByRole('button', { name: 'Signal pillar' }).click();
    await expect(page.getByText('Static', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Clip time')).toBeDisabled();
    await page.getByRole('button', { name: 'Reset view' }).click();
    const before = await model.screenshot();
    await model.dragTo(model, { sourcePosition: { x: 120, y: 160 }, targetPosition: { x: 250, y: 250 } });
    await expect.poll(async () => (await model.screenshot()).equals(before)).toBe(false);
    await page.getByRole('button', { name: 'Reset view' }).click();
    await expect.poll(async () => (await model.screenshot()).equals(before)).toBe(true);
    await page.getByLabel('Lighting').selectOption('Side light');
    await expect.poll(async () => (await model.screenshot()).equals(before)).toBe(false);
    const lit = await model.screenshot();
    await page.getByRole('button', { name: 'Base colour' }).click();
    await expect.poll(async () => (await model.screenshot()).equals(lit)).toBe(false);
    await page.getByLabel('Surface').selectOption('Material');
    await expect.poll(async () => (await model.screenshot()).equals(lit)).toBe(true);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
    expect(errors).toEqual([]);
});

test('load failure can be retried and late completions never replace a new choice', async ({ page }) => {
    const beacon = /\/atlas-beacon\..*glb$/;
    await page.route(beacon, (route) => route.abort(), { times: 1 });
    await page.goto(studio);
    const button = page.getByRole('button', { name: 'Atlas beacon' });
    await button.click();
    await expect(page.getByText(/Cannot load Atlas beacon/)).toBeVisible();
    await button.click();
    await expect(page.getByLabel('Animation')).toHaveValue('Orbit');
    const release = Promise.withResolvers<void>();
    const pillar = /\/signal-pillar\..*glb$/;
    await page.route(pillar, async (route) => {
        await release.promise;
        await route.continue();
    });
    const pending = page.waitForRequest(pillar);
    await page.getByRole('button', { name: 'Signal pillar' }).click();
    await pending;
    await page.getByRole('button', { name: 'Rallar explorer' }).click();
    await expect(page.getByLabel('Animation')).toHaveValue('Idle');
    const late = page.waitForResponse(pillar);
    release.resolve();
    await (await late).finished();
    await page.getByLabel('Animation').selectOption('Interact');
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByLabel('Clip time')).not.toHaveValue('0');
    await expect(page.getByText(/17 joints/)).toBeVisible();
    expect((await page.request.get(studio + 'ar-eye-hunter-v1/unselected.glb')).status()).toBe(404);
});

async function openCollection(page: Page, collection: readonly (StudioAsset | StudioLayout)[]) {
    const bundle = await build({
        entryPoints: [resolve(import.meta.dirname, '../../game-asset-preview/preview.ts')],
        define: { STUDIO_ASSETS: JSON.stringify(collection) },
        bundle: true,
        format: 'esm',
        write: false
    });
    await page.route(
        '**/assets/*.js',
        (route) => route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
    );
    await page.goto(studio);
}

test('an empty collection disables all model and selection controls', async ({ page }) => {
    await openCollection(page, []);
    await expect(page.getByText('No assets selected by any game.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reset view' })).toBeDisabled();
    for (
        const name of [
            'Animation',
            'Clip time',
            'Wireframe',
            'Skeleton',
            'Attachments',
            'Surface',
            'Lighting',
            'Selection',
            'Quality',
            'Detail'
        ]
    ) {
        await expect(page.getByLabel(name)).toBeDisabled();
    }
});

async function expectPose(page: Page, marker: Node) {
    const position = marker.getWorldTranslation().map((value) => value.toFixed(3)).join(', ') + ' m';
    const [, y, , w] = marker.getWorldRotation();
    const yawDegrees = 2 * Math.atan2(y, w) * 180 / Math.PI;
    await expect(page.getByText(position, { exact: true })).toBeVisible();
    const heading = page.getByText(/^-?\d+\.\d°$/);
    await expect(heading).toBeVisible();
    const difference = Number.parseFloat(await heading.innerText()) - yawDegrees;
    const nearestTurn = Math.round(difference / 360);
    expect(Math.abs(difference - nearestTurn * 360)).toBeLessThanOrEqual(0.05);
}

async function showOnlyLayers(page: Page, names: readonly string[]) {
    for (const checkbox of await page.getByRole('checkbox').all()) {
        const label = await checkbox.locator('..').innerText();
        if (!names.includes(label.trim())) {
            await checkbox.uncheck();
        }
    }
}

test('inspect the authored light colour and radius independently of the studio lighting', async ({ page }, info) => {
    const path = 'assets/3d/layouts/vault-bay/';
    const raw = await new NodeIO().read(path + 'vault-bay.glb');
    const lantern = raw.getRoot().listNodes().find((node) => node.getName() === 'VaultLantern')!;
    const { lightingMarkers }: { lightingMarkers: { anchor: string; color: string; }[]; } = JSON.parse(
        readFileSync(path + 'layout.json', 'utf8')
    );
    const { color } = lightingMarkers.find((item) => item.anchor === lantern.getName())!;
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(studio);
    await page.getByRole('button', { name: 'Vault bay' }).click();
    const lights = page.getByRole('checkbox', { name: 'Lighting markers' });
    await expect(lights).toBeChecked();
    const choice = page.getByRole('combobox', { name: 'Inspect' });
    await choice.selectOption({ label: lantern.getName() });
    await expectPose(page, lantern);
    await expect(page.getByText('Colour').locator('..')).toContainText(color);
    await expect(page.getByText('Radius').locator('..')).toContainText(lantern.getWorldScale()[1].toFixed(3) + ' m');
    await showOnlyLayers(page, ['Lighting markers']);
    await expect(choice.getByRole('option')).toHaveCount(1);
    const canvas = page.getByLabel('Three.js model');
    const isolated = await canvas.screenshot({ path: info.outputPath('lantern.png') });
    const pixels = await sharp(isolated).removeAlpha().raw().toBuffer();
    const rgb = Number.parseInt(color.slice(1), 16);
    expect(pixels.some((_, index) => index % 3 === 0 && pixels.readUIntBE(index, 3) === rgb)).toBe(true);
    await page.getByRole('combobox', { name: 'Lighting', exact: true }).selectOption('Dusk');
    expect((await canvas.screenshot()).equals(isolated)).toBe(true);
    await lights.uncheck();
    await expect(choice).toBeDisabled();
    await expect(page.getByText('Radius')).toHaveCount(0);
    expect((await canvas.screenshot()).equals(isolated)).toBe(false);
    await page.getByRole('button', { name: 'Arena lanes' }).click();
    await expect(lights).toBeChecked();
    await choice.selectOption({ label: 'ArenaLamp' });
    await expect(page.getByText('Lighting marker', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320);
});

test('inspect the authored navigation footprint and hide all other layers', async ({ page }, info) => {
    const raw = await new NodeIO().read('assets/3d/layouts/arena-lanes/arena-lanes.glb');
    const crossing = raw.getRoot().listNodes().find((node) => node.getName() === 'ArenaCrossing')!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(studio);
    await page.getByRole('button', { name: 'Arena lanes' }).click();
    const surfaces = page.getByRole('checkbox', { name: 'Navigation surfaces' });
    await expect(surfaces).toBeChecked();
    const canvas = page.getByLabel('Three.js model');
    const choice = page.getByRole('combobox', { name: 'Inspect' });
    await choice.selectOption({ label: crossing.getName() });
    await expectPose(page, crossing);
    const [width, , depth] = crossing.getWorldScale();
    await expect(page.getByText('Size XZ').locator('..')).toContainText(
        width.toFixed(3) + ', ' + depth.toFixed(3) + ' m'
    );
    await showOnlyLayers(page, ['Navigation surfaces']);
    await expect(choice).toHaveValue('arena-crossing');
    await expect(choice.getByRole('option')).toHaveCount(1);
    const isolated = await canvas.screenshot({ path: info.outputPath('crossing.png') });
    await surfaces.uncheck();
    await expect(choice).toBeDisabled();
    await expect(page.getByText('Size XZ')).toHaveCount(0);
    expect((await canvas.screenshot()).equals(isolated)).toBe(false);
    await page.getByRole('button', { name: 'Vault bay' }).click();
    await expect(surfaces).toBeChecked();
    await choice.selectOption({ label: 'VaultApproach' });
    await expect(page.getByText('Navigation surface', { exact: true })).toBeVisible();
});

for (const width of [1280, 390]) {
    test('inspect and reset oriented collision boxes at width ' + width, async ({ page }, info) => {
        const raw = await new NodeIO().read('assets/3d/layouts/arena-lanes/arena-lanes.glb');
        const box = raw.getRoot().listNodes().find((node) => node.getName() === 'CoverAudit1')!;
        await page.setViewportSize({ width, height: 844 });
        await page.goto(studio);
        await page.getByRole('button', { name: 'Arena lanes' }).click();
        const boxes = page.getByRole('checkbox', { name: 'Collision boxes' });
        await expect(boxes).toBeChecked({ timeout: 4000 });
        const canvas = page.getByLabel('Three.js model');
        const choice = page.getByRole('combobox', { name: 'Inspect' });
        await choice.selectOption({ label: box.getName() });
        await expect(page.getByText('Collision box', { exact: true })).toBeVisible();
        await expectPose(page, box);
        const size = box.getWorldScale().map((value) => value.toFixed(3)).join(', ') + ' m';
        await expect(page.getByText('Size XYZ').locator('..')).toContainText(size);
        await page.screenshot({ path: info.outputPath('boxes.png'), fullPage: true });
        await showOnlyLayers(page, ['Collision boxes']);
        await expect(choice).toHaveValue('cover-audit-1');
        await expect(choice.getByRole('option')).toHaveCount(4);
        const selected = await canvas.screenshot();
        await choice.selectOption('cover-policy-2');
        expect((await canvas.screenshot()).equals(selected)).toBe(false);
        await canvas.dragTo(canvas, { sourcePosition: { x: 120, y: 160 }, targetPosition: { x: 250, y: 250 } });
        await choice.selectOption('cover-audit-1');
        expect((await canvas.screenshot()).equals(selected)).toBe(false);
        await page.getByRole('button', { name: 'Reset view' }).click();
        await expect.poll(async () => (await canvas.screenshot()).equals(selected)).toBe(true);
        await boxes.uncheck();
        await expect(choice).toBeDisabled();
        await expect(page.getByText('No selection')).toBeVisible();
        await expect(page.getByText('Size XYZ')).toHaveCount(0);
        expect((await canvas.screenshot()).equals(selected)).toBe(false);
        expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
    });
}

test('inspect interaction anchors with scenery, alone and with no layers selected', async ({ page }, info) => {
    await page.goto(studio);
    const interactions = page.getByRole('checkbox', { name: 'Interactions' });
    const choice = page.getByRole('combobox', { name: 'Inspect' });
    const canvas = page.getByLabel('Three.js model');
    for (
        const { layout, label, anchor, action } of [
            { layout: 'arena-lanes', label: 'Arena lanes', anchor: 'PickupNorth', action: 'pickup' },
            { layout: 'vault-bay', label: 'Vault bay', anchor: 'SearchKiosk', action: 'search' }
        ]
    ) {
        const raw = await new NodeIO().read('assets/3d/layouts/' + layout + '/' + layout + '.glb');
        const node = raw.getRoot().listNodes().find((item) => item.getName() === anchor)!;
        await page.getByRole('button', { name: label }).click();
        await expect(interactions).toBeChecked({ timeout: 4000 });
        const mixed = await canvas.screenshot();
        await interactions.uncheck();
        expect((await canvas.screenshot()).equals(mixed)).toBe(false);
        await interactions.check();
        await choice.selectOption({ label: anchor });
        await expect(page.getByText('Interaction anchor', { exact: true })).toBeVisible();
        await expect(page.getByText(action, { exact: true })).toBeVisible();
        await expectPose(page, node);
        await showOnlyLayers(page, ['Interactions']);
        await expect(choice).toHaveValue(layout === 'arena-lanes' ? 'pickup-north' : 'search-kiosk');
        const isolated = await canvas.screenshot({ path: info.outputPath(layout + '-interactions.png') });
        await interactions.uncheck();
        await expect(choice).toBeDisabled();
        await expect(page.getByText('No selection')).toBeVisible();
        await expect(page.getByText(action, { exact: true })).toHaveCount(0);
        expect((await canvas.screenshot()).equals(isolated)).toBe(false);
    }
});

test(
    'inspect proposed spawns alone and alongside models without leaking selection across layouts',
    async ({ page }, info) => {
        const document = await new NodeIO().read('assets/3d/layouts/arena-lanes/arena-lanes.glb');
        const marker = document.getRoot().listNodes().find((node) => node.getName() === 'Spawn3')!;
        await page.goto(studio);
        const lanes = page.getByRole('button', { name: 'Arena lanes' });
        await lanes.click();
        const models = page.getByRole('checkbox', { name: 'Models' });
        const markers = page.getByRole('checkbox', { name: 'Proposed spawns' });
        const choice = page.getByRole('combobox', { name: 'Inspect' });
        const canvas = page.getByLabel('Three.js model');
        await expect(markers).toBeChecked({ timeout: 4000 });
        await expect(page.getByText(/5 m grid/)).toBeVisible();
        await showOnlyLayers(page, ['Models', 'Proposed spawns']);
        await expect(choice.getByRole('option')).toHaveCount(22);
        const both = await canvas.screenshot();
        await markers.uncheck();
        await expect(choice.getByRole('option')).toHaveCount(16);
        expect((await canvas.screenshot()).equals(both)).toBe(false);
        await markers.check();
        await choice.selectOption('spawn-3');
        await expect(page.getByText('Proposed spawn', { exact: true })).toBeVisible();
        await expectPose(page, marker);
        const selected = await canvas.screenshot({ path: info.outputPath('both.png') });
        await models.uncheck();
        await expect(choice).toHaveValue('spawn-3');
        await expect(choice.getByRole('option')).toHaveCount(6);
        const isolated = await canvas.screenshot();
        expect(isolated.equals(selected)).toBe(false);
        await choice.selectOption('spawn-1');
        expect((await canvas.screenshot()).equals(isolated)).toBe(false);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: 'Reset view' }).click();
        await expect(choice).toBeInViewport();
        await page.screenshot({ path: info.outputPath('spawn-phone.png'), fullPage: true });
        await page.getByRole('button', { name: 'Vault bay' }).click();
        await expect(page.getByRole('checkbox', { name: 'Interactions' })).toBeChecked();
        await expect(page.getByRole('heading', { name: 'Placement data' })).toBeVisible();
        await expect(page.getByText('SearchKiosk')).toHaveCount(1);
        expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
        await expect(markers).toBeHidden();
        await expect(page.getByText('spawn-1')).toHaveCount(0);
        await page.getByRole('button', { name: 'Atlas beacon' }).click();
        await expect(page.getByLabel('Animation')).toHaveValue('Orbit');
        await expect(choice).toBeHidden();
        await lanes.click();
        await expect(models).toBeChecked();
        await expect(choice).toHaveValue('acid-1');
    }
);

test('reset view keeps both placement outlines inside a wide viewport', async ({ page }, info) => {
    await page.setViewportSize({ width: 1920, height: 680 });
    await page.goto(studio);
    await page.getByRole('button', { name: 'Vault bay' }).click();
    const placement = page.getByRole('combobox', { name: 'Inspect' });
    await placement.selectOption('east');
    await page.getByRole('button', { name: 'Reset view' }).click();
    const scene = page.getByLabel('Three.js model');
    const east = await scene.screenshot({ path: info.outputPath('wide-east.png') });
    await placement.selectOption({ label: 'PillarWest' });
    const west = await scene.screenshot({ path: info.outputPath('wide-west.png') });
    // Only the outline changes between these views. A clipped outline reaches the image edge.
    const { data, info: image } = await sharp(east).raw().toBuffer({ resolveWithObject: true });
    const other = await sharp(west).raw().toBuffer();
    const { width, height, channels } = image;
    let margin = Infinity;
    for (let i = 0; i < data.length; i++) {
        if (data[i] !== other[i]) {
            const pixel = Math.floor(i / channels);
            const x = pixel % width;
            const y = Math.floor(pixel / width);
            margin = Math.min(margin, x, y, width - x - 1, height - y - 1);
        }
    }
    expect(Number.isFinite(margin)).toBe(true);
    expect(margin).toBeGreaterThan(0);
});

test(
    'selecting each vault pillar highlights one shared model at its authored pose across view changes',
    async ({ page }, info) => {
        const path = 'assets/3d/layouts/vault-bay/';
        const raw = await new NodeIO().read(path + 'vault-bay.glb');
        const { placements }: { placements: Pick<LayoutPlacement, 'id' | 'anchor' | 'model'>[]; } = JSON.parse(
            readFileSync(path + 'layout.json', 'utf8')
        );
        const nodes = new Map(raw.getRoot().listNodes().map((node) => [node.getName(), node]));
        const requests: string[] = [];
        page.on('request', (request) => {
            if (request.url().includes('/relic-hunters-v1/signal-pillar.')) {
                requests.push(request.url());
            }
        });
        await page.goto(studio);
        const bay = page.getByRole('button', { name: 'Vault bay' });
        await bay.click({ timeout: 3000 });
        await expect(page.getByRole('status').first()).toHaveText(new RegExp('^' + placements.length + ' placements '));
        const anchor = page.getByRole('combobox', { name: 'Inspect' });
        const scene = page.getByLabel('Three.js model');
        const bounds = (await scene.getAttribute('data-bounds'))!.split(',').map(Number);
        for (const pillar of placements.filter((item) => item.model === 'signal-pillar')) {
            await anchor.selectOption(pillar.id);
            const node = nodes.get(pillar.anchor)!;
            await expectPose(page, node);
            const [x, y, z] = node.getWorldTranslation();
            expect(bounds[0]).toBeLessThan(x);
            expect(bounds[3]).toBeGreaterThan(x);
            expect(bounds[4]).toBeGreaterThan(y);
            expect(bounds[2]).toBeLessThan(z);
            expect(bounds[5]).toBeGreaterThan(z);
        }
        await anchor.selectOption('east');
        const east = await scene.screenshot();
        await anchor.selectOption('west');
        await expect.poll(async () => (await scene.screenshot()).equals(east)).toBe(false);
        await page.screenshot({ path: info.outputPath('vault-bay.png') });
        expect(requests).toHaveLength(1);
        await page.getByRole('button', { name: 'Signal pillar' }).click();
        await expect(page.getByText('Static', { exact: true })).toBeVisible();
        await expect(anchor).toBeHidden();
        await bay.click();
        await anchor.selectOption('east');
        await expect.poll(async () => (await scene.screenshot()).equals(east)).toBe(true);
    }
);

async function openLandmark(
    page: Page,
    layers: Partial<Pick<StudioLayout, 'collisionBoxes' | 'navigationSurfaces' | 'lightingMarkers'>>
) {
    const source = new Document();
    const buffer = source.createBuffer();
    const vertices = source.createAccessor().setType('VEC3').setBuffer(buffer)
        .setArray(new Float32Array([1, 2, 3, 2, 2, 3, 1, 3, 2]));
    const triangle = source.createPrimitive().setAttribute('POSITION', vertices);
    source.createScene().addChild(source.createNode().setMesh(source.createMesh().addPrimitive(triangle)));
    const body = Buffer.from(await new NodeIO().writeBinary(source));
    await page.route('**/marker.glb', (route) => route.fulfill({ body, contentType: 'model/gltf-binary' }));
    await openCollection(page, [{
        id: 'hall',
        game: 'vault',
        label: 'Vault',
        files: { marker: 'marker.glb' },
        spawns: [],
        interactions: [],
        collisionBoxes: [],
        navigationSurfaces: [],
        lightingMarkers: [],
        ...layers,
        placements: [{ id: 'one', anchor: 'Tip', model: 'marker', translation: [5, 1, 2], yaw: Math.PI / 2, scale: 2 }]
    }]);
}

test('collision corners determine the frame after a quarter turn', async ({ page }) => {
    await openLandmark(page, {
        collisionBoxes: [
            { id: 'box', anchor: 'Wall', translation: [5, 4, 0], yaw: Math.PI / 2, dimensions: [4, 6, 8] }
        ]
    });
    // After yaw the eight-metre depth spans X and the four-metre width spans Z.
    await expect(page.getByLabel('Three.js model')).toHaveAttribute('data-bounds', '-1,1,-2,9,7,6');
});

test('the frame fits a rotated horizontal surface at its own elevation', async ({ page }) => {
    await openLandmark(page, {
        navigationSurfaces: [{
            id: 'lane',
            anchor: 'Lane',
            translation: [0, 2, 0],
            yaw: Math.PI / 2,
            dimensions: [4, 16]
        }]
    });
    // The rotated depth spans X. The model alone contributes the upper Y and Z limits.
    await expect(page.getByLabel('Three.js model')).toHaveAttribute('data-bounds', '-8,2,-2,8,7,6');
});

test('the full point-light radius determines the frame regardless of authored yaw', async ({ page }) => {
    await openLandmark(page, {
        lightingMarkers: [{
            id: 'lamp',
            anchor: 'Lamp',
            translation: [1, 2, 3],
            yaw: Math.PI / 5,
            scale: 8,
            color: '#4400FF'
        }]
    });
    await expect(page.getByLabel('Three.js model')).toHaveAttribute('data-bounds', '-7,-6,-5,9,10,11');
});

test('an asymmetric landmark faces the same way as in the Babylon vault', async ({ page }) => {
    await openLandmark(page, {});
    await expect(page.getByLabel('Placement')).toHaveValue('one');
    await expect(page.getByRole('checkbox', { name: 'Interactions' })).toBeHidden();
    // In Babylon the loaded vertices reflect X. Mirror the final Z back into Studio coordinates.
    await expect(page.getByLabel('Three.js model')).toHaveAttribute('data-bounds', '-1,5,4,1,7,6');
});
