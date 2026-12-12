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
import sharp from 'sharp';
import {
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import type { SelectedAsset } from '../../../../scripts/prepare-game-assets/asset-description.ts';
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
const sourceBudget = { ...marker.budget, bytes: 8192, textureSize: 2, textureBytes: 100 };
const gameBudget = { ...marker.budget, textureSize: 1, textureBytes: 16 };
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
    expect(original.index.marker).toHaveLength(1);
    const [{ file, digest, bytes, triangles, textureBytes, textureSize }] = original.index.marker;
    expect({ triangles, textureBytes, textureSize }).toEqual({ triangles: 2, textureBytes: 0, textureSize: 0 });
    const glb = readFileSync(join(original.directory, file));
    expect(bytes).toBe(glb.length);
    expect(digest).toBe(createHash('sha256').update(glb).digest('hex'));
    expect(file).toBe(`marker.${digest}.glb`);
    const document = await io.readBinary(glb);
    expect(document.getRoot().listNodes().map((node) => node.getName())).toContain('marker');
    expect(document.getRoot().listMaterials()).toHaveLength(1);
    const primitive = document.getRoot().listMeshes()[0].listPrimitives()[0];
    expect(primitive.getAttribute('COLOR_0')?.getElement(0, [])).toEqual([1, 0.5, 0]);
    expect((await readPrepared()).index).toEqual(original.index);

    await writeMarker(1, 0.5);
    const edited = await readPrepared();
    expect(edited.index.marker[0].file).not.toBe(file);
    writeSelection([]);
    expect((await readPrepared()).index).toEqual({});
});

it('rejects flat geometry with a matching zero-height sidecar before it can silently disappear at every LOD', async () => {
    await writeMarker(0);
    writeDescription({ ...marker, bounds: { ...marker.bounds, max: [2, 0, 1] } });
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*positive height/);
});

it('keeps an untextured base that fits exactly even if indexing the same triangles costs more', async () => {
    const original = await readPrepared();
    writeSelection([{ id: 'marker', budget: { ...marker.budget, bytes: original.index.marker[0].bytes } }]);
    expect((await readPrepared()).index).toEqual(original.index);
});

it('does not overwrite an occupied digest path or publish a selection pointing to different bytes', async () => {
    const original = await readPrepared();
    writeSelection([]);
    await readPrepared();
    const path = join(original.directory, original.index.marker[0].file);
    writeFileSync(path, 'occupied');
    writeSelection([selectedMarker]);
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*digest/i);
    expect(readFileSync(path, 'utf8')).toBe('occupied');
    expect(readIndex(original.directory)).toEqual({});
});

it('preserves pillar colours and the emissive UV band at every detail and sorts props by ID', async () => {
    cpSync('assets/3d/signal-pillar', join(root, 'assets/3d/signal-pillar'), { recursive: true });
    const selection = [{
        id: 'signal-pillar',
        budget: { bytes: 262144, triangles: 2000, materials: 1, textureSize: 512, textureBytes: 5592400 }
    }];
    writeSelection(selection);
    const prepared = await readPrepared();
    const levels = prepared.index['signal-pillar'];
    expect(levels.map((entry) => entry.textureSize)).toEqual([512, 256, 128, 64]);
    expect(levels[0].triangles).toEqual(642);
    expect(levels[3].triangles).toBeLessThan(levels[0].triangles / 4);
    for (const [level, entry] of levels.entries()) {
        const glb = readFileSync(join(prepared.directory, entry.file));
        expect(entry.digest).toBe(createHash('sha256').update(glb).digest('hex'));
        const pillar = await io.readBinary(glb);
        const primitive = pillar.getRoot().listMeshes()[0].listPrimitives()[0];
        expect(primitive.getAttribute('COLOR_0')).toBeTruthy();
        const uv = primitive.getAttribute('TEXCOORD_0');
        const indices = primitive.getIndices();
        if (!indices || !uv) {
            throw new Error('Missing indexed pillar UVs');
        }
        expect(indices.getCount()).toBe(entry.triangles * 3);
        let luminous = 0;
        let crossing = 0;
        for (let i = 0; i < indices.getCount(); i += 3) {
            const corners = [0, 1, 2].filter((offset) => uv.getElement(indices.getScalar(i + offset), [0, 0])[1] < 0.1);
            if (corners.length === 3) {
                luminous++;
            }
            else if (corners.length) {
                crossing++;
            }
        }
        expect({ luminous, crossing }).toEqual({ luminous: 38, crossing: 0 });
        const emission = primitive.getMaterial()?.getEmissiveTexture();
        expect(emission?.getSize()).toEqual([512 >> level, 512 >> level]);
        if (level > 0) {
            expect(entry.triangles).toBeLessThan(levels[level - 1].triangles);
            expect(entry.textureBytes).toBeLessThan(levels[level - 1].textureBytes);
        }
    }

    writeSelection([...selection, selectedMarker]);
    expect(Object.keys((await readPrepared()).index)).toEqual(['marker', 'signal-pillar']);
});

it('resamples colour and emission in linear light, preserves linear channels, shares packed maps and hashes edits', async () => {
    await writeTexturedMarker(80);
    const raw = readFileSync(join(root, 'assets/3d/marker/marker.glb'));
    writeSelection([{ id: marker.id, budget: { ...gameBudget, bytes: raw.length - 1 } }]);
    const original = await readPrepared();
    expect(original.index.marker[0].bytes).toBeLessThan(raw.length);
    const prepared = await io.read(join(original.directory, original.index.marker[0].file));
    const material = prepared.getRoot().listMaterials()[0];
    expect(material.getMetallicRoughnessTexture()).toBe(material.getOcclusionTexture());
    expect(await readPixel(material.getOcclusionTexture()?.getImage())).toEqual([128, 80, 240]);
    expect(await readPixel(material.getBaseColorTexture()?.getImage())).toEqual([188, 188, 188]);
    expect(await readPixel(material.getEmissiveTexture()?.getImage())).toEqual([188, 0, 0]);
    expect(prepared.getRoot().listTextures()).toHaveLength(4);
    const normal = await readPixel(material.getNormalTexture()?.getImage());
    expect(normal[0]).toBeCloseTo(128, -1);
    expect(normal[2]).toBeGreaterThan(250);
    expect((await readPrepared()).index).toEqual(original.index);
    await writeMarker(1);
    await writeTexturedMarker(100);
    expect((await readPrepared()).index.marker[0].file).not.toBe(original.index.marker[0].file);
});

it('keeps fern openings and glass transparency across all prepared detail levels', async () => {
    cpSync('assets/3d/fern-screen', join(root, 'assets/3d/fern-screen'), { recursive: true });
    writeSelection([{
        id: 'fern-screen',
        budget: { bytes: 65536, triangles: 80, materials: 3, textureSize: 256, textureBytes: 349524 }
    }]);
    const { directory, index } = await readPrepared();
    const levels = index['fern-screen'];
    expect(levels.map((level) => level.textureSize)).toEqual([256, 128, 64, 32]);
    for (const level of levels) {
        const model = await io.read(join(directory, level.file));
        const materials = model.getRoot().listMaterials();
        const glass = materials.find((material) => material.getAlphaMode() === 'BLEND');
        expect(glass?.getBaseColorFactor()[3]).toBeCloseTo(0.29);
        const fern = materials.find((material) => material.getAlphaMode() === 'MASK');
        expect(fern?.getAlphaCutoff()).toBe(0.5);
        const image = fern?.getBaseColorTexture()?.getImage();
        if (!image) {
            throw new Error('Missing foliage map');
        }
        const { data: rgba, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
        expect(info.channels).toBe(4);
        const coverage = rgba.filter((value, i) => i % 4 === 3 && value >= 128).length / level.textureSize ** 2;
        expect(coverage).toBeGreaterThan(0.32);
        expect(coverage).toBeLessThan(0.43);
    }
});

it('weights blended colours by opacity without leaking hidden white texels', async () => {
    const document = await writeTexturedMarker(80);
    const source = document.getRoot().listMaterials()[0];
    source.setAlphaMode('BLEND');
    writeFileSync(join(root, 'assets/3d/marker/marker.glb'), await io.writeBinary(document));
    const { directory, index } = await readPrepared();
    const model = await io.read(join(directory, index.marker[0].file));
    const material = model.getRoot().listMaterials()[0];
    const [red, green, blue, alpha] = await readPixel(material.getBaseColorTexture()?.getImage());
    expect([red, green, blue]).toEqual([0, 0, 0]);
    expect(alpha).toBeCloseTo(127.5, -1);
});

it('filters identical colour and occlusion images independently at lower detail', async () => {
    const document = await writeTexturedMarker(80);
    const source = document.getRoot().listMaterials()[0];
    const image = source.getBaseColorTexture()?.getImage();
    if (!image) {
        throw new Error('Missing base colour');
    }
    source.getOcclusionTexture()?.setImage(image);
    writeFileSync(join(root, 'assets/3d/marker/marker.glb'), await io.writeBinary(document));
    writeSelection([{ id: marker.id, budget: { ...sourceBudget, textureBytes: 80 } }]);

    const { directory, index } = await readPrepared();
    expect(index.marker.map((level) => level.textureBytes)).toEqual([80, 20]);
    const lower = await io.read(join(directory, index.marker[1].file));
    const material = lower.getRoot().listMaterials()[0];
    expect(await readPixel(material.getBaseColorTexture()?.getImage())).toEqual([188, 188, 188]);
    expect(await readPixel(material.getOcclusionTexture()?.getImage())).toEqual([128, 128, 128]);
});

it.each([
    { source: { ...sourceBudget, textureSize: 1 }, game: gameBudget, failure: /raw.*1px/i },
    { source: { ...sourceBudget, textureBytes: 99 }, game: gameBudget, failure: /raw.*100.*99/i },
    { source: sourceBudget, game: { ...gameBudget, textureSize: 2, textureBytes: 79 }, failure: /prepared.*80.*79/i },
    { source: sourceBudget, game: { ...gameBudget, bytes: 100 }, failure: /prepared.*bytes.*100/i },
    { source: sourceBudget, game: marker.budget, failure: /prepared.*textureSize/i }
])('keeps the last good index on an unmet budget of $failure', async ({ source, game, failure }) => {
    const original = await readPrepared();
    await writeTexturedMarker(80);
    writeDescription({ ...marker, budget: source });
    writeSelection([{ id: marker.id, budget: game }]);
    expect((await prepareGameAssets(root, app)).left).toMatch(failure);
    expect(readIndex(original.directory)).toEqual(original.index);
});

it.each([
    { change: 'corrupt pixels', failure: /raw image 0 expected decodable/i },
    { change: 'external image', failure: /external/i },
    { change: 'broken texture reference', failure: /UNRESOLVED_REFERENCE/i },
    { change: 'mixed colour spaces', failure: /sRGB.*linear/i },
    { change: 'mixed opacity', failure: /shared.*alpha/i },
    { change: 'shared alpha', failure: /shared.*alpha/i },
    { change: 'negative cutoff', failure: /alphaCutoff/ },
    { change: 'excessive cutoff', failure: /alphaCutoff/ },
    { change: 'invalid opacity', failure: /baseColorFactor/ },
    { change: 'invalid mode', failure: /alpha mode.*BROKE/ },
    { change: 'wrong UV set', failure: /TEXCOORD/i }
])('keeps the last good index on $change', async ({ change, failure }) => {
    const original = await readPrepared();
    const document = await writeTexturedMarker(80);
    const material = document.getRoot().listMaterials()[0];
    const source = join(root, 'assets/3d/marker/marker.glb');
    let malformed: Uint8Array | undefined;
    switch (change) {
        case 'corrupt pixels': {
            const bytes = readFileSync(source);
            const start = bytes.indexOf('IDAT');
            expect(start).toBeGreaterThan(0);
            bytes[start + 4] ^= 255;
            malformed = bytes;
            break;
        }
        case 'broken texture reference':
        case 'external image': {
            const bytes = readFileSync(source);
            const end = 20 + bytes.readUInt32LE(12);
            const json = JSON.parse(bytes.toString('utf8', 20, end));
            if (change === 'external image') {
                json.images[0] = { uri: '../a.png' };
            }
            else {
                json.textures[0].source = 9;
            }
            bytes.fill(32, 20, end);
            bytes.write(JSON.stringify(json), 20, end - 20);
            malformed = bytes;
            break;
        }
        case 'mixed opacity': {
            material.setAlphaMode('MASK');
            const mesh = document.getRoot().listMeshes()[0];
            const opaque = document.createMaterial().setBaseColorTexture(material.getBaseColorTexture());
            mesh.addPrimitive(mesh.listPrimitives()[0].clone().setMaterial(opaque));
            writeDescription({ ...marker, budget: { ...sourceBudget, triangles: 4, materials: 2 } });
            break;
        }
        case 'shared alpha':
            material.setAlphaMode('BLEND').setEmissiveTexture(material.getBaseColorTexture());
            break;
        case 'negative cutoff':
        case 'excessive cutoff':
            material.setAlphaMode('MASK').setAlphaCutoff(change === 'negative cutoff' ? -0.1 : 1.1);
            break;
        case 'invalid opacity':
            material.setAlphaMode('BLEND').setBaseColorFactor([1, 1, 1, 1.1]);
            break;
        case 'invalid mode': {
            material.setAlphaMode('BLEND');
            const bytes = Buffer.from(await io.writeBinary(document));
            bytes.write('BROKE', bytes.indexOf('BLEND'));
            malformed = bytes;
            break;
        }
        case 'wrong UV set':
            material.getNormalTextureInfo()?.setTexCoord(1);
            break;
        case 'mixed colour spaces':
            material.setOcclusionTexture(material.getBaseColorTexture());
            break;
    }
    writeFileSync(source, malformed ?? await io.writeBinary(document));
    expect((await prepareGameAssets(root, app)).left).toMatch(failure);
    expect(readIndex(original.directory)).toEqual(original.index);
});

async function readPixel(image: Uint8Array | null | undefined) {
    if (!image) {
        throw new Error('Missing prepared map');
    }
    const pixels = await sharp(image).raw().toBuffer({ resolveWithObject: true });
    expect([pixels.info.width, pixels.info.height]).toEqual([1, 1]);
    return Array.from(pixels.data);
}

async function writeTexturedMarker(roughness: number) {
    writeDescription({ ...marker, budget: sourceBudget });
    writeSelection([{ id: marker.id, budget: gameBudget }]);
    const source = join(root, 'assets/3d/marker/marker.glb');
    const document = await io.read(source);
    const buffer = document.getRoot().listBuffers()[0];
    const primitive = document.getRoot().listMeshes()[0].listPrimitives()[0];
    primitive.setAttribute(
        'TEXCOORD_0',
        document.createAccessor().setBuffer(buffer).setType('VEC2').setArray(new Float32Array([0, 0, 0.5, 1, 1, 0, 0, 0, 1, 0, 0.5, 1]))
    );
    primitive.setAttribute('NORMAL', document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(new Float32Array(Array(6).fill([0, 1, 0]).flat())));
    const material = document.getRoot().listMaterials()[0];
    const raw = { width: 2, height: 2, channels: 4 } as const;
    async function createMap(row: number[]) {
        const image = await sharp(Buffer.from([...row, ...row]), { raw }).png().toBuffer();
        return document.createTexture().setImage(image).setMimeType('image/png');
    }
    material.setBaseColorTexture(await createMap([0, 0, 0, 255, 255, 255, 255, 0]));
    material.setEmissiveTexture(await createMap([0, 0, 0, 255, 255, 0, 0, 0])).setEmissiveFactor([1, 1, 1]);
    const packed = [0, roughness, 240, 255, 255, roughness, 240, 0];
    material.setOcclusionTexture(await createMap(packed));
    material.setMetallicRoughnessTexture(await createMap(packed));
    const normal = await sharp({ create: { ...raw, background: { r: 128, g: 128, b: 255 } } }).jpeg().toBuffer();
    material.setNormalTexture(document.createTexture().setImage(normal).setMimeType('image/jpeg'));
    writeFileSync(source, await io.writeBinary(document));
    return document;
}

it.each([
    { selection: [missing, { id: 'missing', budget: { ...marker.budget, triangles: 1 } }], failure: /missing.*unique/i },
    { selection: [missing, { ...missing, id: '../secret' }], failure: /secret.*expected/i },
    { selection: [selectedMarker, missing], failure: /missing.*ENOENT/i }
])('rejects $selection without replacing a working batch', async ({ selection, failure }) => {
    const original = await readPrepared();
    const path = join(original.directory, original.index.marker[0].file);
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
    expect(published.marker[0].file).not.toBe(original.index.marker[0].file);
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

it('rejects a camera, unapplied transform and a missing material on an otherwise valid model', async () => {
    const source = join(root, 'assets/3d/marker/marker.glb');
    const document = await io.read(source);
    const node = document.getRoot().listNodes()[0];
    node.setCamera(document.createCamera().setType('perspective').setYFov(1).setZNear(0.1));
    writeFileSync(source, await io.writeBinary(document));
    expect((await prepareGameAssets(root, app)).left).toMatch(/marker.*cameras.*expected/i);
    node.getCamera()?.dispose();
    node.setScale([1, 1.001, 1]);
    document.getRoot().listMeshes()[0].listPrimitives()[0].setMaterial(null);
    writeFileSync(source, await io.writeBinary(document));
    const failure = (await prepareGameAssets(root, app)).left;
    expect(failure).toMatch(/transform.*identity/);
    expect(failure).toMatch(/expected a material/);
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

function writeSelection(selection: SelectedAsset[]) {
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
    primitive.setAttribute(
        'COLOR_0',
        document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(new Float32Array(Array(6).fill([1, 0.5, 0]).flat()))
    );
    const mesh = document.createMesh().addPrimitive(primitive);
    document.createScene().addChild(document.createNode('marker').setMesh(mesh));
    document.createMaterial('discard me');
    writeFileSync(join(root, 'assets/3d/marker/marker.glb'), await io.writeBinary(document));
}
