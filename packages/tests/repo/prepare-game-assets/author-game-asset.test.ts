import { Document, NodeIO } from '@gltf-transform/core';
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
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

import { authorGameAsset } from '../../../../scripts/prepare-game-assets/author-game-asset.ts';
import { computeDigest } from '../../../../scripts/prepare-game-assets/prepare-game-assets.ts';

vi.mock('node:fs/promises', { spy: true });

const id = 'signal-pillar';
const directory = 'assets/3d/signal-pillar';
const glb = directory + '/signal-pillar.glb';
const blend = directory + '/signal-pillar.blend';
const candidate = readFileSync(glb);
const budget = { bytes: 262144, triangles: 2000, materials: 1, textureSize: 512, textureBytes: 5592400 };
const run = vi.fn(async (args: readonly string[]) => {
    writeFileSync(args[args.length - 2], candidate);
});
let root: string;
let exporter: string;

beforeEach(() => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'artist-')));
    root = join(parent, 'my game');
    exporter = join(parent, 'local driver');
    writeFileSync(exporter, '');
    cpSync(directory, join(root, directory), { recursive: true });
    for (const app of ['first', 'second']) {
        mkdirSync(join(root, 'apps', app), { recursive: true });
        writeFileSync(join(root, 'apps', app, 'game-assets.json'), JSON.stringify([{ id, budget }]));
    }
    run.mockClear();
    return () => rmSync(parent, { recursive: true, force: true });
});

it('inspects a shared prop without Blender or a configured exporter', async () => {
    const result = await authorGameAsset({ root, args: ['inspect', id], exporter: undefined }, run);
    expect(result.right?.consumers.map(({ app }) => app)).toEqual(['first', 'second']);
    expect(result.right?.paths).toContain('apps/second/game-assets.json');
    expect(run).not.toHaveBeenCalled();
});

it('checks exact bytes and leaves a stale export in place', async () => {
    const request = { root, args: ['check', id], exporter };
    expect((await authorGameAsset(request, run)).right?.digest).toBe(computeDigest(candidate));
    const path = join(root, glb);
    const stale = Buffer.from(candidate);
    stale[stale.length - 1] ^= 1;
    writeFileSync(path, stale);
    expect((await authorGameAsset(request, run)).left).toContain('stale');
    expect(readFileSync(path).equals(stale)).toBe(true);
    expect(readdirSync(root).sort()).toEqual(['apps', 'assets']);
});

it('prepares both consumers, replacing only the selected GLB', async () => {
    const path = join(root, glb);
    writeFileSync(path, 'stale');
    cpSync('assets/3d/atlas-beacon', join(root, 'assets/3d/atlas-beacon'), { recursive: true });
    const untouched = [blend, directory + '/asset.json', 'assets/3d/atlas-beacon/atlas-beacon.glb'];
    const hashes = () => untouched.map((file) => computeDigest(readFileSync(join(root, file))));
    const before = hashes();
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.right?.prepared?.first).toEqual(expect.arrayContaining([expect.stringMatching(/^[a-f0-9]{64}$/)]));
    expect(result.right?.prepared?.second).toEqual(result.right?.prepared?.first);
    expect(run).toHaveBeenCalledExactlyOnceWith([
        '--background',
        '--factory-startup',
        '--disable-autoexec',
        join(root, blend),
        '--python-exit-code',
        '1',
        '--python',
        exporter,
        '--',
        expect.stringContaining(glb),
        'static'
    ]);
    expect(readFileSync(path).equals(candidate)).toBe(true);
    expect(hashes()).toEqual(before);
    expect(existsSync(join(root, 'apps/first/.artifacts'))).toBe(false);
});

it('preserves the published export and warns when staging cleanup fails', async ({ onTestFinished }) => {
    const path = join(root, glb);
    writeFileSync(path, 'old');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(rm).mockImplementation(async (directory, options) => {
        if (readFileSync(path).equals(candidate)) {
            throw new Error('cleanup denied');
        }
        rmSync(directory, options);
    });
    onTestFinished(() => {
        vi.mocked(rm).mockReset();
        warning.mockRestore();
    });
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(readFileSync(path).equals(candidate)).toBe(true);
    expect(result.right?.digest, result.left).toBe(computeDigest(candidate));
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('cleanup denied'));
});

it('keeps the original when the second consumer rejects the model', async () => {
    writeFileSync(join(root, glb), 'old');
    writeFileSync(join(root, 'apps/second/game-assets.json'), JSON.stringify([{ id, budget: { ...budget, bytes: 1 } }]));
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toMatch(/second.*bytes/);
    expect(readFileSync(join(root, glb), 'utf8')).toBe('old');
    expect(readdirSync(root).sort()).toEqual(['apps', 'assets']);
});

it('resolves a new binding against the candidate layout', async () => {
    const key = 'layouts/hall';
    const layout = join(root, 'assets/3d', key);
    mkdirSync(layout, { recursive: true });
    writeFileSync(join(root, 'apps/second/game-layouts.json'), '["hall"]');
    writeFileSync(join(layout, 'hall.blend'), 'scene');
    writeFileSync(join(layout, 'hall.glb'), 'obsolete');
    writeFileSync(
        join(layout, 'layout.json'),
        JSON.stringify({
            id: 'hall',
            creator: 'Studio',
            sourceRevision: '2',
            rights: 'Original',
            placements: [{ id: 'left', anchor: 'PillarLeft', model: id }]
        })
    );
    const scene = new Document();
    scene.createScene().addChild(scene.createNode('PillarLeft').setTranslation([2, 0, 4]));
    run.mockImplementationOnce(async (args) => {
        expect(args.at(-1)).toBe('layout');
        writeFileSync(args[args.length - 2], await new NodeIO().writeBinary(scene));
    });
    const result = await authorGameAsset({ root, args: ['export', key], exporter }, run);
    expect(result.right?.prepared?.second).toMatchObject({
        placements: [expect.objectContaining({ anchor: 'PillarLeft', translation: [2, 0, 4] })]
    });
});

it.each([glb, blend, directory + '/asset.json', 'apps/first/game-assets.json'])('protects concurrent edits to %s', async (file) => {
    run.mockImplementationOnce(async (args) => {
        writeFileSync(args[args.length - 2], candidate);
        writeFileSync(join(root, file), 'artist edit');
    });
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toContain('changed');
    expect(readFileSync(join(root, file), 'utf8')).toBe('artist edit');
});

it('rejects missing and redirected inputs and an in-repository exporter before starting Blender', async () => {
    const request = { root, args: ['export', id], exporter };
    for (const bad of [undefined, 'relative', exporter + '.missing', join(root, blend)]) {
        expect((await authorGameAsset({ ...request, exporter: bad }, run)).left).toContain('RALLAR_BLENDER_EXPORTER');
    }
    const path = join(root, blend);
    renameSync(path, path + '.original');
    expect((await authorGameAsset(request, run)).left).toContain(blend);
    symlinkSync(path + '.original', path);
    expect((await authorGameAsset(request, run)).left).toContain('redirected');
    expect(run).not.toHaveBeenCalled();
});

it('rejects a candidate replaced while consumer checks are running', async () => {
    run.mockImplementationOnce(async (args) => {
        const output = args[args.length - 2];
        writeFileSync(output, candidate);
        const altered = Buffer.from(candidate);
        altered.write('Changed', altered.indexOf('Blender'));
        setImmediate(writeFileSync, output, altered);
    });
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toContain('changed');
    expect(readFileSync(join(root, glb)).equals(candidate)).toBe(true);
});

it('rejects a missing consumer in the staged selections', async () => {
    run.mockImplementationOnce(async (args) => {
        const output = args[args.length - 2];
        writeFileSync(output, candidate);
        writeFileSync(join(output.slice(0, -glb.length), 'apps/second/game-assets.json'), '[]');
    });
    writeFileSync(join(root, glb), 'old');
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toContain('changed');
    expect(readFileSync(join(root, glb), 'utf8')).toBe('old');
});

it('rejects an exporter that redirects the candidate to the original file', async () => {
    run.mockImplementationOnce(async (args) => {
        symlinkSync(join(root, glb), args[args.length - 2]);
    });
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toContain('redirected');
    expect(readFileSync(join(root, glb)).equals(candidate)).toBe(true);
});

it('cleans up after an exporter failure with partial output', async () => {
    run.mockImplementationOnce(async (args) => {
        writeFileSync(args[args.length - 2], 'partial');
        throw new Error('Blender failed');
    });
    const result = await authorGameAsset({ root, args: ['export', id], exporter }, run);
    expect(result.left).toContain('Blender failed');
    expect(readFileSync(join(root, glb)).equals(candidate)).toBe(true);
    expect(readdirSync(root).sort()).toEqual(['apps', 'assets']);
});
