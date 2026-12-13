import { NodeIO } from '@gltf-transform/core';
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import {
    beforeEach,
    expect,
    it
} from 'vitest';

import { createGameAssetPlugin } from '../../../../scripts/prepare-game-assets/create-game-asset-plugin.ts';
import { prepareGameAssets } from '../../../../scripts/prepare-game-assets/prepare-game-assets.ts';
import { readAssetConsumers } from '../../../../scripts/prepare-game-assets/read-game-selection.ts';

const io = new NodeIO();
const model = 'signal-pillar';
const west = { id: 'west', anchor: 'West', model };
const east = { id: 'east', anchor: 'East', model };
const spawn = { id: 'entry', anchor: 'Entry' };
const interaction = { id: 'console', anchor: 'Console', action: 'open-door' };
const box = { id: 'barrier', anchor: 'Barrier' };
const surface = { id: 'lane', anchor: 'Lane' };
const light = { id: 'lamp', anchor: 'Lamp', color: '#fAa210' };
const environment = { sky: '#F5F4ff', ground: '#331122', key: '#ffddAA' };
const proposals = {
    spawns: [spawn],
    interactions: [interaction],
    collisionBoxes: [box],
    navigationSurfaces: [surface],
    lightingMarkers: [light]
};
const description = { id: 'hall', sourceRevision: '1', creator: 'Studio', rights: 'Original', placements: [west, east] };
const app = 'test-game';
let root: string;
let selection: string;
let sidecar: string;
let glb: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'game-layout-'));
    const game = join(root, 'apps', app);
    const source = join(root, 'assets/3d/layouts/hall');
    mkdirSync(game, { recursive: true });
    mkdirSync(source, { recursive: true });
    selection = join(game, 'game-layouts.json');
    sidecar = join(source, 'layout.json');
    glb = join(source, 'hall.glb');
    const { budget } = JSON.parse(readFileSync('assets/3d/signal-pillar/asset.json', 'utf8'));
    cpSync('assets/3d/signal-pillar', join(root, 'assets/3d/signal-pillar'), { recursive: true });
    writeFileSync(join(game, 'game-assets.json'), JSON.stringify([{ id: model, budget }]));
    writeFileSync(selection, '["hall"]');
    writeFileSync(sidecar, JSON.stringify(description));
    writeLayout([{ name: 'East' }, { name: 'West' }]);
    return () => rmSync(root, { recursive: true, force: true });
});

it('distinguishes model bindings from all placements of a layout with the same name', async () => {
    const door = { id: 'door', anchor: 'Door', model: 'gate' };
    const budget = { bytes: 1, materials: 1, triangles: 1 };
    const selected = [model, door.model, 'hall'].map((id) => ({ id, budget }));
    writeFileSync(join(root, 'apps', app, 'game-assets.json'), JSON.stringify(selected));
    writeFileSync(sidecar, JSON.stringify({ ...description, placements: [west, door, east] }));
    writeLayout([{ name: 'West' }, { name: 'Door' }, { name: 'East' }]);
    mkdirSync(join(root, 'apps/arena'));
    writeFileSync(join(root, 'apps/arena/game-assets.json'), JSON.stringify([{ id: model, budget }]));

    const pillars = await readAssetConsumers(root, { kind: 'model', id: model });
    expect(pillars.right).toEqual([
        { app: 'arena', layouts: [] },
        { app, layouts: [{ id: 'hall', placements: [east, west] }] }
    ]);
    const layout = await readAssetConsumers(root, { kind: 'layout', id: 'hall' });
    expect(layout.right).toEqual([{ app, layouts: [{ id: 'hall', placements: [door, east, west] }] }]);
    const unplaced = await readAssetConsumers(root, { kind: 'model', id: 'hall' });
    expect(unplaced.right).toEqual([{ app, layouts: [{ id: 'hall', placements: [] }] }]);
});

it.each(['serve', 'build'] as const)('embeds the selected layout with base-relative model URLs for %s', async (command) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, environment, ...proposals }));
    writeLayout([east, west, ...Object.values(proposals).flat()].map(({ anchor }) => ({ name: anchor })));
    const directory = join(root, 'apps', app);
    const config = await resolveConfig({
        root: directory,
        configFile: false,
        base: '/vault/',
        plugins: [createGameAssetPlugin(directory)]
    }, command);
    const files = JSON.parse(config.define?.['import.meta.env.GAME_ASSET_FILES']);
    const layouts = JSON.parse(config.define?.['import.meta.env.GAME_ASSET_LAYOUTS']);
    expect(files[model][0].heightMetres).toBe(4.8);
    expect(layouts.hall).toEqual({
        environment,
        placements: [east, west].map((item) => ({ ...item, translation: [0, 0, 0], yaw: 0, scale: 1 }))
    });
    const folder = command === 'build' ? 'assets' : '.artifacts/game-assets';
    expect(config.base + files[model][0].file).toMatch(new RegExp('^/vault/' + folder + '/signal-pillar[.][a-f0-9]+[.]glb$'));
});

it('embeds an empty collection for a game with no selected resources', async () => {
    const directory = join(root, 'apps', app);
    rmSync(selection);
    writeFileSync(join(directory, 'game-assets.json'), '[]');
    const config = await resolveConfig({
        root: directory,
        configFile: false,
        plugins: [createGameAssetPlugin(directory)]
    }, 'build');
    expect(JSON.parse(config.define?.['import.meta.env.GAME_ASSET_LAYOUTS'])).toEqual({});
});

it('composes nested transforms in glTF space and shares one unchanged model index', async () => {
    rmSync(selection);
    const original = await readPrepared();
    expect(original.layouts).toEqual({});
    const index = join(original.directory, 'index.json');
    const bytes = readFileSync(index);
    writeFileSync(selection, '["hall"]');
    writeFileSync(sidecar, JSON.stringify({ ...description, referenceSpanMetres: 120, ...proposals }));
    writeLayout([
        { name: 'Bay', translation: [2, 0, 3], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2], children: [1, 3, 4, 5, 6, 7] },
        { name: 'West', translation: [1, 0, 0], rotation: [0, -0.5, 0, Math.sqrt(0.75)], scale: [0.25, 0.25, 0.25] },
        { name: 'East' },
        { name: 'Entry', translation: [0, 1, 2] },
        { name: 'Console', translation: [2, 3, 1], scale: [0.75, 0.75, 0.75] },
        { name: box.anchor, translation: [3, 1, -1], rotation: [0, -0.5, 0, Math.sqrt(0.75)], scale: [3, 1, 0.5] },
        { name: surface.anchor, translation: [1, 2, 3], rotation: [0, 0.5, 0, Math.sqrt(0.75)], scale: [2, 9, 5] },
        { name: light.anchor, translation: [-1, 3, 2], scale: [3, 3, 3] }
    ], [0, 2]);
    const prepared = await readPrepared();
    expect(prepared.layouts.hall.referenceSpanMetres).toBe(120);
    expect(prepared.layouts.hall.spawns).toEqual([
        { ...spawn, translation: [expect.closeTo(6), 2, expect.closeTo(3)], yaw: expect.closeTo(Math.PI / 2), scale: 2 }
    ]);
    expect(prepared.layouts.hall.interactions).toEqual([
        { ...interaction, translation: [expect.closeTo(4), 6, expect.closeTo(-1)], yaw: expect.closeTo(Math.PI / 2), scale: 1.5 }
    ]);
    expect(prepared.layouts.hall.collisionBoxes).toEqual([
        {
            ...box,
            translation: [expect.closeTo(0), 2, expect.closeTo(-3)],
            yaw: expect.closeTo(Math.PI / 6),
            dimensions: [expect.closeTo(6), 2, expect.closeTo(1)]
        }
    ]);
    expect(prepared.layouts.hall.navigationSurfaces).toEqual([
        {
            ...surface,
            translation: [expect.closeTo(8), 4, expect.closeTo(1)],
            yaw: expect.closeTo(5 * Math.PI / 6),
            dimensions: [expect.closeTo(4), expect.closeTo(10)]
        }
    ]);
    expect(prepared.layouts.hall.lightingMarkers).toEqual([
        { ...light, translation: [expect.closeTo(6), 6, expect.closeTo(5)], yaw: expect.closeTo(Math.PI / 2), scale: 6 }
    ]);
    expect(prepared.layouts.hall.placements).toEqual([
        { ...east, translation: [0, 0, 0], yaw: 0, scale: 1 },
        { ...west, translation: [expect.closeTo(2), 0, expect.closeTo(1)], yaw: expect.closeTo(Math.PI / 6), scale: expect.closeTo(0.5) }
    ]);
    expect(prepared.index).toEqual(original.index);
    expect(await readPrepared()).toEqual(prepared);
    expect(readFileSync(index)).toEqual(bytes);
});

it.each([
    { marker: { ...spawn, id: 'west' }, issue: /duplicate.*west/ },
    { marker: { ...spawn, anchor: 'East' }, issue: /East.*once/ },
    { marker: { ...spawn, anchor: 'Missing' }, issue: /Missing.*leaf/ },
    { marker: { ...spawn, model }, issue: /spawns.*additional/ }
])('rejects a spawn with an invalid binding $marker', async ({ marker, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, spawns: [marker] }));
    writeLayout([{ name: 'East' }, { name: 'West' }, { name: 'Entry' }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { item: { ...interaction, id: spawn.id }, issue: /duplicate.*entry/ },
    { item: { ...interaction, anchor: spawn.anchor }, issue: /Entry.*once/ },
    { item: { ...interaction, action: 'Open door' }, issue: /interactions.*action/ },
    { item: { id: interaction.id, anchor: interaction.anchor }, issue: /interactions.*action/ }
])('rejects invalid interaction $item', async ({ item, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, spawns: [spawn], interactions: [item] }));
    writeLayout([{ name: 'West' }, { name: 'East' }, { name: 'Entry' }, { name: 'Console' }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { item: { ...box, id: interaction.id }, issue: /duplicate.*console/ },
    { item: { ...box, anchor: interaction.anchor }, issue: /Console.*once/ },
    { item: { ...box, dimensions: [1, 2, 3] }, issue: /collisionBoxes.*additional/ }
])('rejects invalid collision box binding $item', async ({ item, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, interactions: [interaction], collisionBoxes: [item] }));
    writeLayout([{ name: 'West' }, { name: 'East' }, { name: 'Console' }, { name: box.anchor, scale: [2, 1, 3] }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { leaf: { scale: [0, 1, 1] }, issue: /Barrier.*scale/ },
    { leaf: { scale: [1, -2, 1] }, issue: /Barrier.*scale/ },
    { leaf: { rotation: [1, 0, 0, 0] }, issue: /Barrier.*yaw/ },
    { leaf: { scale: [1, 2, 3] }, parent: { scale: [1, 2, 1] }, issue: /Bay.*uniform/ }
])('rejects invalid collision transforms $leaf $parent', async ({ leaf, parent, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, collisionBoxes: [box] }));
    writeLayout([{ name: 'West' }, { name: 'East' }, { name: 'Bay', children: [3], ...parent }, { name: box.anchor, ...leaf }], [0, 1, 2]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { binding: { ...surface, id: box.id }, issue: /duplicate.*barrier/ },
    { binding: { ...surface, anchor: box.anchor }, issue: /Barrier.*once/ },
    { binding: surface, leaf: { scale: [1, 1, 0] }, issue: /Lane.*scale/ },
    { binding: surface, leaf: { rotation: [1, 0, 0, 0] }, issue: /Lane.*yaw/ }
])('rejects invalid navigation surface $binding $leaf', async ({ binding, leaf, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, collisionBoxes: [box], navigationSurfaces: [binding] }));
    writeLayout([{ name: 'West' }, { name: 'East' }, { name: box.anchor }, { name: surface.anchor, ...leaf }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { binding: { ...light, id: surface.id }, issue: /duplicate.*lane/ },
    { binding: { ...light, anchor: surface.anchor }, issue: /Lane.*once/ },
    { binding: { ...light, color: '#ABC' }, issue: /lightingMarkers.*color/ },
    { binding: { ...light, color: '#ABCDEX' }, issue: /lightingMarkers.*color/ },
    { binding: { id: light.id, anchor: light.anchor }, issue: /lightingMarkers.*color/ },
    { binding: light, leaf: { scale: [1, 2, 1] }, issue: /Lamp.*uniform/ }
])('rejects invalid lighting marker $binding $leaf', async ({ binding, leaf, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, navigationSurfaces: [surface], lightingMarkers: [binding] }));
    writeLayout([{ name: 'West' }, { name: 'East' }, { name: surface.anchor }, { name: light.anchor, ...leaf }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it('changes the layout palette without changing a model digest or placement', async () => {
    const before = await readPrepared();
    writeFileSync(sidecar, JSON.stringify({ ...description, environment }));
    const after = await readPrepared();
    expect(after.layouts.hall).toEqual({ ...before.layouts.hall, environment });
    expect(after.index).toEqual(before.index);
});

it.each([
    { sky: '#123456', ground: '#654321' },
    { ...environment, sky: '#fff' },
    { ...environment, ground: '#654321ff' },
    { ...environment, key: 'orange' },
    { ...environment, intensity: 0.5 }
])('rejects an incomplete or invalid environment %j', async (palette) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, environment: palette }));
    expect((await prepareGameAssets(root, app)).left).toMatch(/layout.json\/environment/);
});

it.each([0, -2, '120'])('rejects an unusable reference span %s', async (referenceSpanMetres) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, referenceSpanMetres }));
    expect((await prepareGameAssets(root, app)).left).toMatch(/referenceSpanMetres/);
});

it('keeps the previous index and GLBs after a simultaneous valid model edit and broken layout', async () => {
    const prepared = await readPrepared();
    expect(prepared.layouts.hall.navigationSurfaces).toEqual([]);
    expect(prepared.layouts.hall.lightingMarkers).toEqual([]);
    const before = readdirSync(prepared.directory).map((file) => readFileSync(join(prepared.directory, file)));
    const source = join(root, 'assets/3d/signal-pillar/signal-pillar.glb');
    const asset = await io.read(source);
    asset.getRoot().listMaterials()[0].setBaseColorFactor([0.1, 0.2, 0.3, 1]);
    writeFileSync(source, await io.writeBinary(asset));
    writeFileSync(sidecar, JSON.stringify({ ...description, collisionBoxes: [{ ...box, anchor: 'Lost' }] }));
    expect((await prepareGameAssets(root, app)).left).toMatch(/test-game.*hall.*Lost/);
    expect(readdirSync(prepared.directory).map((file) => readFileSync(join(prepared.directory, file)))).toEqual(before);
    writeFileSync(sidecar, JSON.stringify(description));
    expect((await readPrepared()).index[model][0].digest).not.toEqual(prepared.index[model][0].digest);
});

it.each([
    { other: { ...west, id: 'east' }, issue: /east/ },
    { other: { ...west, anchor: 'East' }, issue: /East/ },
    { other: { ...west, model: 'unselected' }, issue: /unselected/ }
])('rejects duplicate or unresolved placement $other', async ({ other, issue }) => {
    writeFileSync(sidecar, JSON.stringify({ ...description, placements: [other, east] }));
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { nodes: [{ name: 'East' }, { name: 'East' }, { name: 'West' }], issue: /East/ },
    { nodes: [{ name: 'East' }, { name: 'West' }, { name: 'Extra' }], issue: /Extra/ },
    { nodes: [{ name: 'East' }, { name: 'West' }], roots: [0], issue: /unreachable|reachable/ },
    { nodes: [{ name: 'East', children: [0] }, { name: 'West' }], issue: /glTF|cycle/ },
    { nodes: [{ name: 'East' }, { name: 'West', scale: [-1, 1, 1] }], issue: /West.*scale/ },
    { nodes: [{ name: 'East' }, { name: 'West', scale: [1, 2, 1] }], issue: /West.*scale/ },
    { nodes: [{ name: 'East' }, { name: 'West', scale: [0, 0, 0] }], issue: /West.*scale/ },
    { nodes: [{ name: 'East' }, { name: 'West', rotation: [1, 0, 0, 0] }], issue: /West.*yaw/ },
    { nodes: [{ name: 'East' }, { name: 'West', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1] }], issue: /matrix/i }
])('rejects malformed placement graph $nodes', async ({ nodes, roots, issue }) => {
    writeLayout(nodes, roots);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it('rejects external data and embedded model geometry in a layout', async () => {
    writeLayout([{ name: 'West' }], [0], { buffers: [{ byteLength: 8, uri: '../private.bin' }] });
    expect((await prepareGameAssets(root, app)).left).toMatch(/external/);
    cpSync('assets/3d/signal-pillar/signal-pillar.glb', glb);
    expect((await prepareGameAssets(root, app)).left).toMatch(/meshes/);
});

it.each(['null', '["../hall"]', '["hall","hall"]'])('rejects invalid layout selection %s', async (value) => {
    writeFileSync(selection, value);
    expect((await prepareGameAssets(root, app)).left).toMatch(/game-layouts.json/);
});

it.each(['selection', 'folder', 'export'])('rejects redirected layout %s', async (kind) => {
    const path = kind === 'selection' ? selection : kind === 'folder' ? join(root, 'assets/3d/layouts/hall') : glb;
    const outside = join(root, 'outside');
    renameSync(path, outside);
    symlinkSync(outside, path);
    expect((await prepareGameAssets(root, app)).left).toMatch(/redirected/);
});

async function readPrepared() {
    const prepared = await prepareGameAssets(root, app);
    if (!prepared.right) {
        throw new Error(prepared.left);
    }
    return prepared.right;
}

// Write the JSON chunk directly so even malformed graphs reach preparation unchanged.
function writeLayout(nodes: object[], roots = nodes.map((_, i) => i), extra = {}) {
    const json = JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: roots }], nodes, ...extra });
    const header = readFileSync('assets/3d/layouts/vault-bay/vault-bay.glb').subarray(0, 20);
    const chunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, ' ');
    chunk.write(json);
    header.writeUInt32LE(20 + chunk.length, 8);
    header.writeUInt32LE(chunk.length, 12);
    writeFileSync(glb, Buffer.concat([header, chunk]));
}
