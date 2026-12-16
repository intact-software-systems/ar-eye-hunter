import {
    getBounds,
    NodeIO,
    type Document,
    type Root
} from '@gltf-transform/core';
import {
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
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

import type { AssetDescription, SelectedAsset } from '../../../../scripts/prepare-game-assets/asset-description.ts';
import { createGameAssetPlugin } from '../../../../scripts/prepare-game-assets/create-game-asset-plugin.ts';
import { prepareGameAssets } from '../../../../scripts/prepare-game-assets/prepare-game-assets.ts';

const app = 'animated-game';
const io = new NodeIO();
const explorer = readDescription('rallar-explorer');
const beacon = readDescription('atlas-beacon');
let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'game-animation-'));
    mkdirSync(join(root, 'apps', app), { recursive: true });
    for (const asset of [explorer, beacon]) {
        mkdirSync(join(root, 'assets/3d', asset.id), { recursive: true });
        copyFileSync(`assets/3d/${asset.id}/${asset.id}.glb`, source(asset));
        writeDescription(asset);
    }
    writeSelection([explorer, beacon]);
    return () => rmSync(root, { recursive: true, force: true });
});

it('supplies clip durations and source estimates through Vite before any model downloads', async () => {
    const pillar = readDescription('signal-pillar');
    mkdirSync(join(root, 'assets/3d', pillar.id));
    copyFileSync('assets/3d/signal-pillar/signal-pillar.glb', source(pillar));
    writeDescription(pillar);
    writeSelection([explorer, beacon, pillar]);
    const directory = join(root, 'apps', app);
    const config = await resolveConfig({
        root: directory,
        configFile: false,
        plugins: [createGameAssetPlugin(directory)]
    }, 'build');
    const files = JSON.parse(config.define?.['import.meta.env.GAME_ASSET_FILES']);
    const index = JSON.parse(readFileSync(join(directory, '.artifacts/game-assets/index.json'), 'utf8'));
    const timings = {
        [explorer.id]: {
            Idle: 3,
            Walk: 1,
            Run: Math.fround(16 / 24),
            Jump: 0.5,
            Land: Math.fround(10 / 24),
            Interact: Math.fround(26 / 24)
        },
        [beacon.id]: { Orbit: 6 },
        [pillar.id]: {}
    };
    for (const [id, clipSeconds] of Object.entries(timings)) {
        expect(files[id]).toHaveLength(4);
        for (const [detail, level] of files[id].entries()) {
            expect(level.clipSeconds).toEqual(clipSeconds);
            expect(level.bytes).toBe(index[id][detail].bytes);
            expect(level.textureBytes).toBe(index[id][detail].textureBytes);
        }
    }
});

it('retains the rig, hand socket, rigid rest transform and both kinds of keyframes across optimisation', async () => {
    writeDescription({ ...beacon, animation: { ...beacon.animation, attachments: ['Vault'] } });
    const result = await prepareGameAssets(root, app);
    if (!result.right) {
        throw new Error(result.left);
    }
    const { directory, index } = result.right;
    expect((await prepareGameAssets(root, app)).right?.index).toEqual(index);
    for (const asset of [explorer, beacon]) {
        const original = (await io.read(source(asset))).getRoot();
        const levels = index[asset.id];
        expect(levels).toHaveLength(4);
        const base = levels[0];
        expect(base.triangles).toBe(asset === explorer ? 6164 : 4596);
        for (const [level, entry] of levels.entries()) {
            const output = (await io.read(join(directory, entry.file))).getRoot();
            expect(getBounds(output.listScenes()[0])).toEqual(getBounds(original.listScenes()[0]));
            const primitives = output.listMeshes().flatMap((mesh) => mesh.listPrimitives());
            expect(primitives.reduce((sum, p) => sum + (p.getIndices()?.getCount() ?? 0), 0)).toBe(entry.triangles * 3);
            if (level > 0) {
                expect(entry.triangles / base.triangles).toBeLessThan([0.6, 0.25, 0.15][level - 1]);
                expect(entry.bytes).toBeLessThan(levels[level - 1].bytes);
                expect(entry.textureBytes).toBeLessThan(levels[level - 1].textureBytes);
            }
            if (asset === explorer) {
                const joints = output.listSkins()[0].listJoints();
                expect(joints).toHaveLength(17);
                expect(joints.find((joint) => joint.getName() === 'Grip.R')?.getParentNode()?.getName()).toBe('Hand.R');
                for (const primitive of primitives) {
                    expect(primitive.getAttribute('JOINTS_0')).toBeTruthy();
                    expect(primitive.getAttribute('WEIGHTS_0')).toBeTruthy();
                }
            }
            else {
                const orbit = output.listAnimations()[0];
                expect(orbit.getName()).toBe('Orbit');
                expect(orbit.listChannels()[0].getTargetNode()?.getTranslation()[1]).toBeCloseTo(2.18);
            }
            expectUnchangedClips(original, output);
        }
    }
});

function expectUnchangedClips(original: Root, output: Root) {
    expect(output.listAnimations()).toHaveLength(original.listAnimations().length);
    for (const clip of original.listAnimations()) {
        const prepared = output.listAnimations().find((candidate) => candidate.getName() === clip.getName());
        expect(prepared?.listChannels()).toHaveLength(clip.listChannels().length);
        for (const channel of clip.listChannels()) {
            const track = prepared?.listChannels().find((candidate) =>
                candidate.getTargetPath() === channel.getTargetPath() &&
                candidate.getTargetNode()?.getName() === channel.getTargetNode()?.getName()
            );
            expect(track?.getSampler()?.getInput()?.getArray()).toEqual(channel.getSampler()?.getInput()?.getArray());
            expect(track?.getSampler()?.getOutput()?.getArray()).toEqual(channel.getSampler()?.getOutput()?.getArray());
        }
    }
}

it.each([
    { phase: 'raw', limit: { joints: 16 }, issue: /raw.*joints.*17.*16/ },
    { phase: 'prepared', limit: { joints: undefined }, issue: /prepared.*joints/ },
    { phase: 'raw', limit: { animationSeconds: undefined }, issue: /raw.*animationSeconds/ },
    { phase: 'prepared', limit: { animationSeconds: 6.5 }, issue: /prepared.*animationSeconds.*6\.5/ }
])('checks $phase limits for $limit', async ({ phase, limit, issue }) => {
    const limited = { ...explorer, budget: { ...explorer.budget, ...limit } };
    if (phase === 'raw') {
        writeDescription(limited);
    }
    writeSelection([phase === 'prepared' ? limited : explorer]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { animation: undefined, issue: /raw.*static/s },
    { animation: { ...beacon.animation, clips: ['Orbit', 'Orbit'] }, issue: /metadata.*duplicate/i },
    { animation: { ...beacon.animation, clips: [' '] }, issue: /metadata.*pattern/i },
    { animation: { ...beacon.animation, clips: ['Spin'] }, issue: /raw.*Orbit.*Spin/ },
    { animation: { ...beacon.animation, attachments: ['Socket'] }, issue: /raw.*Socket/ },
    { animation: { ...beacon.animation, kind: 'skinned' }, issue: /raw.*skin/is }
])('rejects invalid or mismatched animation metadata $animation', async ({ animation, issue }) => {
    writeDescription({ ...beacon, animation });
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { clip: 'Idle', joint: 'Root' },
    { clip: 'Walk', joint: 'Pelvis' }
])('rejects five metres of horizontal drift on $joint during $clip', async ({ clip, joint }) => {
    const document = await io.read(source(explorer));
    const action = document.getRoot().listAnimations().find((candidate) => candidate.getName() === clip);
    const translation = action?.listChannels().find((channel) => channel.getTargetPath() === 'translation' && channel.getTargetNode()?.getName() === joint);
    const output = translation?.getSampler()?.getOutput();
    if (!output) {
        throw new Error(`Missing ${clip} translation for ${joint}`);
    }
    const last = output.getCount() - 1;
    const position: number[] = output.getElement(last, []);
    position[0] += 5;
    output.setElement(last, position);
    await io.write(source(explorer), document);
    writeSelection([explorer]);
    const failure = (await prepareGameAssets(root, app)).left;
    expect(failure).toContain(clip);
    expect(failure).toContain(joint);
    expect(failure).toContain('in-place');
});

it('allows padding but rejects a fifth joint influence that the studio cannot render', async () => {
    const document = await io.read(source(explorer));
    const primitive = document.getRoot().listMeshes()[0].listPrimitives()[0];
    const weights = primitive.getAttribute('WEIGHTS_0')!;
    const joints = primitive.getAttribute('JOINTS_0')!;
    const size = weights.getCount() * 4;
    const extraWeights = weights.clone().setArray(new Float32Array(size));
    const extraJoints = joints.clone().setArray(new Uint8Array(size));
    primitive.setAttribute('WEIGHTS_1', extraWeights);
    primitive.setAttribute('JOINTS_1', extraJoints);
    joints.setElement(0, [1, 2, 3, 4]);
    weights.setElement(0, [0.25, 0.25, 0.25, 0.25]);
    const budget = { ...explorer.budget, bytes: 2_000_000 };
    writeDescription({ ...explorer, budget });
    writeSelection([{ id: explorer.id, budget }]);
    await io.write(source(explorer), document);
    expect((await prepareGameAssets(root, app)).left).toBeUndefined();

    weights.setElement(0, [0.25, 0.25, 0.25, 0.125]);
    extraJoints.setElement(0, [8, 0, 0, 0]);
    extraWeights.setElement(0, [0.125, 0, 0, 0]);
    await io.write(source(explorer), document);
    expect((await prepareGameAssets(root, app)).left).toMatch(/raw.*WEIGHTS_1.*four joint influences/i);
});

it.each([
    { defect: 'invalid joint', issue: /ACCESSOR_JOINTS_INDEX_OOB/ },
    { defect: 'invalid weights', issue: /ACCESSOR_WEIGHTS_NON_NORMALIZED/ },
    { defect: 'wrong bind pose', issue: /bind.*Root/i },
    { defect: 'missing bind pose', issue: /bind/i },
    { defect: 'duplicate clip', issue: /clips.*Idle/ },
    { defect: 'socket outside skeleton', issue: /Grip.R.*joint/ },
    { defect: 'duplicate socket', issue: /Grip.R.*unique/ },
    { defect: 'animated mesh', issue: /target.*Explorer suit/ },
    { defect: 'detached skeleton', issue: /NODE_SKIN_NO_SCENE/ }
])('rejects a rig with $defect', async ({ defect, issue }) => {
    const document = await io.read(source(explorer));
    corruptRig(document, defect);
    await io.write(source(explorer), document);
    writeSelection([explorer]);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

it.each([
    { defect: 'duplicate channel', issue: /ANIMATION_DUPLICATE_TARGETS/ },
    { defect: 'repeated time', issue: /ANIMATION_INPUT_NON_INCREASING/ },
    { defect: 'late start', issue: /Orbit.*zero/ },
    { defect: 'zero duration', issue: /Orbit.*duration/ },
    { defect: 'animated scene root', issue: /target.*atlas-beacon/ },
    { defect: 'transformed sibling', issue: /Vault.*identity/ },
    { defect: 'unreachable target', issue: /target.*reachable/ }
])('rejects a rigid clip with $defect', async ({ defect, issue }) => {
    const document = await io.read(source(beacon));
    const sceneRoot = document.getRoot().listScenes()[0].listChildren()[0];
    const clip = document.getRoot().listAnimations()[0];
    const channel = clip.listChannels()[0];
    const sampler = channel.getSampler();
    switch (defect) {
        case 'duplicate channel':
            clip.addChannel(channel.clone());
            break;
        case 'repeated time':
            sampler?.getInput()?.setScalar(1, 0);
            break;
        case 'late start':
            sampler?.getInput()?.setScalar(0, 0.01);
            break;
        case 'zero duration':
            sampler?.getInput()?.setArray(new Float32Array([0]));
            sampler?.getOutput()?.setArray(new Float32Array([0, 0, 0, 1]));
            break;
        case 'animated scene root':
            channel.setTargetNode(sceneRoot);
            break;
        case 'transformed sibling':
            sceneRoot.listChildren().find((node) => node.getName() === 'Vault')?.setScale([1, 1.001, 1]);
            break;
        case 'unreachable target':
            channel.setTargetNode(document.createNode('Disconnected'));
            break;
    }
    await io.write(source(beacon), document);
    expect((await prepareGameAssets(root, app)).left).toMatch(issue);
});

function corruptRig(document: Document, defect: string) {
    const model = document.getRoot();
    const skin = model.listSkins()[0];
    const sceneRoot = model.listScenes()[0].listChildren()[0];
    const primitive = model.listMeshes()[0].listPrimitives()[0];
    switch (defect) {
        case 'invalid joint':
            primitive.getAttribute('JOINTS_0')?.setElement(0, [99, 0, 0, 0]);
            break;
        case 'invalid weights':
            primitive.getAttribute('WEIGHTS_0')?.setElement(0, [0.5, 0, 0, 0]);
            break;
        case 'wrong bind pose':
            skin.getInverseBindMatrices()?.setElement(0, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1]);
            break;
        case 'missing bind pose':
            skin.setInverseBindMatrices(null);
            break;
        case 'duplicate clip':
            model.listAnimations().find((clip) => clip.getName() !== 'Idle')?.setName('Idle');
            break;
        case 'socket outside skeleton':
            skin.listJoints().find((joint) => joint.getName() === 'Grip.R')!
                .setName('Palm').addChild(document.createNode('Grip.R'));
            break;
        case 'duplicate socket':
            sceneRoot.addChild(document.createNode('Grip.R'));
            break;
        case 'animated mesh':
            model.listAnimations()[0].listChannels()[0].setTargetNode(model.listNodes().find((node) => node.getSkin()) ?? null);
            break;
        case 'detached skeleton':
            sceneRoot.removeChild(skin.listJoints()[0]);
            break;
    }
}

function source(asset: AssetDescription) {
    return join(root, 'assets/3d', asset.id, asset.id + '.glb');
}

function readDescription(id: string): AssetDescription {
    return JSON.parse(readFileSync(`assets/3d/${id}/asset.json`, 'utf8'));
}

function writeDescription<T extends Pick<AssetDescription, 'id'>>(asset: T) {
    writeFileSync(join(root, 'assets/3d', asset.id, 'asset.json'), JSON.stringify(asset));
}

function writeSelection(assets: SelectedAsset[]) {
    writeFileSync(join(root, 'apps', app, 'game-assets.json'), JSON.stringify(assets.map(({ id, budget }) => ({ id, budget }))));
}
