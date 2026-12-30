import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { effectTargets } from '../../../../apps/fjordfall/src/materials/surface-editor.tsx';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceAtlas } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'trout', { x: 0, z: 7 }), sketch: createTrout() };
it('keeps per-ink effects in a world without rewriting pigments or requiring them on existing objects', () => {
    for (const item of [fish, { ...fish, surfaceEffects: { 1: 'Lights', 3: 'Lava', 64: 'Water' } }]) {
        const scene = { ...world, objects: [item] };
        expect(inspectWorld(JSON.parse(JSON.stringify(scene)))).toEqual({ world: scene, issues: [] });
    }
});
it('rejects invalid effects, empty maps and noncanonical ink keys', () => {
    for (const surfaceEffects of [{}, { 1: 'Fog' }, { 0: 'Water' }, { 65: 'Water' }, { '03': 'Lava' }, { '1.2': 'Lights' }, { 1: { name: 'Lava' } }]) {
        expect(inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...fish, surfaceEffects }] }))).world).toBeUndefined();
    }
});

it('animates each chosen ink independently in the shared texture and freezes a stable frame for reduced motion', () => {
    const atlas = new SurfaceAtlas();
    const grid = fish.sketch.grid.map((_, i) => [1, 2, 3, 4, 17][i] ?? 0);
    const base = { ...fish, sketch: { ...fish.sketch, depth: 1, grid } };
    const normal = new CreationMesh(base, atlas.material);
    const painted = new CreationMesh({ ...base, surfaceEffects: { 1: 'Water', 2: 'Lava', 3: 'Lights' } }, atlas.material);
    function sample(model: CreationMesh, block: number) {
        const { faces, mesh } = model.pieces[0].surface;
        const uv = mesh.geometry.getAttribute('uv');
        const vertex = faces.indexOf(block * 6 + 5) * 4;
        const { data, width, height } = atlas.map.image;
        if (!data) {
            throw new Error('The atlas has no pixels.');
        }
        const x = Math.floor(uv.getX(vertex) * width);
        const y = Math.floor(uv.getY(vertex) * height);
        return Array.from({ length: 16 }, (_, row) => Array.from(data.slice(((y + row) * width + x) * 4, ((y + row) * width + x + 16) * 4)));
    }
    const original = [0, 1, 2, 3, 4].map((i) => sample(normal, i));
    const start = original.map((_, i) => sample(painted, i));
    atlas.animate(0.75, false);
    const version = atlas.map.version;
    atlas.animate(0.751, false);
    expect(atlas.map.version).toBe(version);
    for (const i of [0, 1, 2]) {
        expect(start[i]).not.toEqual(original[i]);
        expect(sample(painted, i)).not.toEqual(start[i]);
    }
    for (const i of [3, 4]) {
        expect(sample(painted, i)).toEqual(original[i]);
    }
    expect(original.map((_, i) => sample(normal, i))).toEqual(original);
    atlas.animate(1, true);
    expect(start.map((_, i) => sample(painted, i))).toEqual(start);
    const frozen = atlas.map.version;
    atlas.animate(9, true);
    expect(atlas.map.version).toBe(frozen);
    normal.dispose();
    painted.dispose();
    atlas.map.dispose();
    atlas.material.dispose();
});

it('protects inks used on locked or hidden parts and lets players remove effects from unused inks', () => {
    const block = fish.sketch.grid.indexOf(3);
    const part = {
        id: 'fin',
        name: 'Fin',
        blocks: [block],
        pivot: block,
        axis: 'x',
        travel: 1,
        light: '#abcdef',
        locked: false,
        hidden: false,
        ability: 'Manual'
    } as const;
    for (const protectedPart of [{ ...part, locked: true }, { ...part, hidden: true }]) {
        const choices = effectTargets({ ...fish, parts: [protectedPart], surfaceEffects: { 45: 'Lights' } });
        expect(choices.find((entry) => entry.ink === 3)?.protectedBy).toBe('Fin');
        expect(choices.find((entry) => entry.ink === 2)?.protectedBy).toBe('');
        expect(choices.find((entry) => entry.ink === 45)?.count).toBe(0);
    }
});

const finish = { transparency: 60, gloss: 75, reflection: 30 };
it('round trips complete paint properties and rejects invalid percentages and pigments', () => {
    const read = (paintProperties: object) => inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...fish, paintProperties }] })));
    expect(read({ 3: finish }).issues).toEqual([]);
    for (
        const invalid of [{}, { 65: finish }, { '02': finish }, { 3: { gloss: 10 } }, { 3: { ...finish, foo: 1 } }, { 3: { ...finish, transparency: 101 } }, {
            3: { ...finish, reflection: -1 }
        }, { 3: { ...finish, gloss: 1.5 } }]
    ) {
        expect(read(invalid).world).toBeUndefined();
    }
});
it('assigns optical properties only to matching faces including a painted face on a different block', () => {
    const atlas = new SurfaceAtlas();
    const sketch = { ...fish.sketch, depth: 1, grid: fish.sketch.grid.map((_, i) => [1, 3][i] ?? 0), faceInks: { 5: 3 } };
    const model = new CreationMesh({ ...fish, sketch, paintProperties: { 3: finish } }, atlas.material);
    const { faces, mesh, translucent } = model.pieces[0].surface;
    expect(translucent).toBe(true);
    const optics = mesh.geometry.getAttribute('paintFinish');
    faces.forEach((address, i) => {
        const match = address === 5 || address >= 6;
        for (let vertex = i * 4; vertex < i * 4 + 4; vertex++) {
            expect(optics.getX(vertex)).toBeCloseTo(match ? .4 : -1);
            expect(optics.getY(vertex)).toBeCloseTo(match ? .75 : 0);
            expect(optics.getZ(vertex)).toBeCloseTo(match ? .3 : 0);
        }
    });
    model.dispose();
    atlas.material.dispose();
    atlas.map.dispose();
});
it('keeps a reset target when only a stored finish remains after repainting', () => {
    expect(effectTargets({ ...fish, paintProperties: { 61: finish } }).find((t) => t.ink === 61)?.count).toBe(0);
});
