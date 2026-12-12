import { Document, NodeIO } from '@gltf-transform/core';
import { createHash } from 'node:crypto';
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { prepareGameAssets } from '../../../../scripts/prepare-game-assets/prepare-game-assets.ts';

vi.mock('node:fs/promises', { spy: true });

const app = 'test-game';
const marker = {
    id: 'marker',
    sourceRevision: 'A',
    rights: 'Original test art',
    bounds: { min: [-2, 0, -1], max: [2, 1, 1] },
    pivot: 'base-centre',
    budget: { bytes: 4096, triangles: 2, materials: 1 }
};
const selectedMarker = { id: marker.id, budget: marker.budget };
const missing = { id: 'missing', budget: marker.budget };
const io = new NodeIO();
let root: string;

beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'game-assets-'));
    mkdirSync(join(root, 'apps', app), { recursive: true });
    mkdirSync(join(root, 'assets/3d/marker'), { recursive: true });
    writeSelection([selectedMarker]);
    writeDescription(marker);
    await writeMarker(1);
    return () => rmSync(root, { recursive: true, force: true });
});

it('publishes only selected assets by stable ID, with reproducible bytes and new URLs after edits', async () => {
    const original = await readPrepared();
    expect(Object.keys(original.index)).toEqual(['marker']);
    const { file, digest, bytes } = original.index.marker;
    const glb = readFileSync(join(original.directory, file));
    expect(bytes).toBe(glb.length);
    expect(digest).toBe(createHash('sha256').update(glb).digest('hex'));
    expect(file).toBe(`marker.${digest}.glb`);
    const document = await io.readBinary(glb);
    expect(document.getRoot().listNodes().map((node) => node.getName())).toContain('marker');
    expect(document.getRoot().listMaterials()).toHaveLength(1);
    expect((await readPrepared()).index).toEqual(original.index);

    await writeMarker(1, 0.5);
    const edited = await readPrepared();
    expect(edited.index.marker.file).not.toBe(file);
    writeSelection([]);
    expect((await readPrepared()).index).toEqual({});
});

it('prepares the tracked arena selection, preserves vertex colours and sorts additional props by ID', async () => {
    cpSync('assets/3d/signal-pillar', join(root, 'assets/3d/signal-pillar'), { recursive: true });
    const selection = join(root, 'apps', app, 'game-assets.json');
    cpSync('apps/ar-eye-hunter-v1/game-assets.json', selection);
    const prepared = await readPrepared();
    const pillar = await io.read(join(prepared.directory, prepared.index['signal-pillar'].file));
    const primitive = pillar.getRoot().listMeshes()[0].listPrimitives()[0];
    expect(primitive.getAttribute('COLOR_0')).toBeTruthy();

    const arena = JSON.parse(readFileSync(selection, 'utf8'));
    writeSelection([...arena, selectedMarker]);
    expect(Object.keys((await readPrepared()).index)).toEqual(['marker', 'signal-pillar']);
});

it.each([
    { selection: [missing, { id: 'missing', budget: { ...marker.budget, triangles: 1 } }], failure: /missing.*unique/i },
    { selection: [missing, { ...missing, id: '../secret' }], failure: /secret.*expected/i },
    { selection: [selectedMarker, missing], failure: /missing.*ENOENT/i }
])('rejects $selection without replacing a working batch', async ({ selection, failure }) => {
    const original = await readPrepared();
    const path = join(original.directory, original.index.marker.file);
    const glb = readFileSync(path);
    await writeMarker(1, 0.5);
    writeSelection(selection);
    expect((await prepareGameAssets(root, app)).left).toMatch(failure);
    expect(readIndex(original.directory)).toEqual(original.index);
    expect(readFileSync(path)).toEqual(glb);
});

it('blocks app traversal before opening the selection', async () => {
    expect((await prepareGameAssets(root, '../outside')).left).toMatch(/outside.*expected/i);
});

it('does not create output through a redirected artifacts directory', async () => {
    const target = join(root, 'other');
    mkdirSync(target);
    symlinkSync(target, join(root, 'apps', app, '.artifacts'));
    expect((await prepareGameAssets(root, app)).left).toMatch(/redirected/);
    expect(existsSync(join(target, 'game-assets'))).toBe(false);
});

it('reports a committed batch as successful even when staging cleanup fails', async () => {
    const original = await readPrepared();
    await writeMarker(1, 0.5);
    vi.mocked(rm).mockRejectedValueOnce(new Error('cleanup denied'));
    const result = await prepareGameAssets(root, app);
    const published = readIndex(original.directory);
    expect(published.marker.file).not.toBe(original.index.marker.file);
    expect(result.right?.index).toEqual(published);
});

it('enforces different app budgets for the same prop', async () => {
    await readPrepared();
    const other = join(root, 'apps', 'small-game');
    mkdirSync(other);
    writeFileSync(
        join(other, 'game-assets.json'),
        JSON.stringify([
            { id: 'marker', budget: { ...marker.budget, triangles: 1 } }
        ])
    );
    expect((await prepareGameAssets(root, 'small-game')).left).toMatch(/marker.*triangles actual 2.*expected.*1/);
});

it('checks full dimensions even when each endpoint is within tolerance', async () => {
    writeDescription({ ...marker, bounds: { min: [-1.991, 0, -1], max: [1.991, 1, 1] } });
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*dimensions.*4.*expected.*3.982/);
});

it('rejects a selected source redirected outside its asset folder', async () => {
    const source = join(root, 'assets/3d/marker/marker.glb');
    const outside = join(root, 'other.glb');
    renameSync(source, outside);
    symlinkSync(outside, source);
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*expected/i);
});

it('rejects invalid glTF even when its visible geometry is unchanged', async () => {
    const source = join(root, 'assets/3d/marker/marker.glb');
    const glb = readFileSync(source);
    glb.writeUInt32LE(glb.length + 4, 8);
    writeFileSync(source, glb);
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*glTF.*expected/i);
});

it('rejects a camera, unapplied transform, and transparent surface on an otherwise valid model', async () => {
    const source = join(root, 'assets/3d/marker/marker.glb');
    const document = await io.read(source);
    const node = document.getRoot().listNodes()[0];
    node.setCamera(document.createCamera().setType('perspective').setYFov(1).setZNear(0.1));
    writeFileSync(source, await io.writeBinary(document));
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*cameras.*expected/i);
    node.getCamera()?.dispose();
    node.setScale([1, 1.001, 1]);
    document.getRoot().listMeshes()[0].listPrimitives()[0].getMaterial()?.setAlphaMode('BLEND');
    writeFileSync(source, await io.writeBinary(document));
    const failure = (await prepareGameAssets(root, app)).left;
    expect(failure).toMatch(/transform.*identity/);
    expect(failure).toMatch(/BLEND.*OPAQUE/);
});

it('rejects an external URI without resolving it', async () => {
    const json = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: '../private.bin', byteLength: 4 }] });
    const glb = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, ' ');
    glb.write('glTF');
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(glb.length - 20, 12);
    glb.write('JSON', 16);
    glb.write(json, 20);
    writeFileSync(join(root, 'assets/3d/marker/marker.glb'), glb);
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*external.*expected/i);
});

it.each([
    { description: { ...marker, rights: undefined }, failure: /rights/ },
    { description: { ...marker, id: 'other' }, failure: /other.*marker/ },
    { description: { ...marker, budget: { ...marker.budget, triangles: 1 } }, failure: /triangles.*2.*expected.*1/ },
    { description: { ...marker, budget: { ...marker.budget, bytes: 10 } }, failure: /bytes.*expected.*10/ }
])('reports $failure against the asset description', async ({ description, failure }) => {
    writeDescription(description);
    expect((await prepareGameAssets(root, app)).left).toMatch(failure);
});

it('measures geometry against the stated dimensions and pivot independently', async () => {
    await writeMarker(2);
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*bounds.*2.*expected/i);
    await writeMarker(2, 0, 1);
    writeDescription({ ...marker, bounds: { min: [-2, 1, -1], max: [2, 3, 1] } });
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*pivot.*1.*expected/i);
});

async function readPrepared() {
    const result = await prepareGameAssets(root, app);
    if (!result.right) {
        throw new Error(result.left);
    }
    expect(readIndex(result.right.directory)).toEqual(result.right.index);
    return result.right;
}

function readIndex(directory: string) {
    return JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'));
}

function writeSelection(selection: (typeof selectedMarker)[]) {
    writeFileSync(join(root, 'apps', app, 'game-assets.json'), JSON.stringify(selection));
}

function writeDescription(description: object) {
    writeFileSync(join(root, 'assets/3d/marker/asset.json'), JSON.stringify(description));
}

async function writeMarker(height: number, tip = 0, base = 0) {
    const document = new Document();
    const buffer = document.createBuffer();
    const positions = document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(
        new Float32Array([
            -2,
            base,
            -1,
            tip,
            base + height,
            0,
            2,
            base,
            -1,
            -2,
            base,
            -1,
            2,
            base,
            -1,
            0,
            base,
            1
        ])
    );
    const primitive = document.createPrimitive().setAttribute('POSITION', positions).setMaterial(document.createMaterial());
    const mesh = document.createMesh().addPrimitive(primitive);
    document.createScene().addChild(document.createNode('marker').setMesh(mesh));
    document.createMaterial('discard me');
    writeFileSync(join(root, 'assets/3d/marker/marker.glb'), await io.writeBinary(document));
}
