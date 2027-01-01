import { Mesh, MeshLambertMaterial, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { BLOCK_SIZE, computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { BuildMarkers } from '../../../../apps/fjordfall/src/scene/editing/build-markers.ts';
import { createVoxelMesh } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const blank = createSketch();
const centre = 32 * 64 + 32;
const material = new MeshLambertMaterial();
const item = { ...createObject(createWorld('art'), 'pin', { x: 0, z: 0 }), surface: 'Smooth' as const };
const pin = { ...blank, grid: blank.grid.map((_, i) => Number(i === centre)), depth: 1 };
it('rounds a single block while retaining at least three quarters of its diameter', () => {
    const { mesh } = createVoxelMesh(computeVolume(pin), material, { ...item, sketch: pin });
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox!.getSize(new Vector3()).divideScalar(BLOCK_SIZE);
    for (const side of size.toArray()) {
        expect(side).toBeGreaterThanOrEqual(.749);
        expect(side).toBeLessThan(.99);
    }
    const n = mesh.geometry.attributes.normal;
    expect(Math.abs(n.getY(0))).toBeGreaterThan(.4);
});

it('leaves a one-block opening and preserves each stripe and face finish at the picked address', () => {
    const grid = blank.grid.map((_, i) => Math.abs(i % 64 - 32) < 3 && Math.abs(Math.floor(i / 64) - 32) < 3 && i !== centre ? 1 + i % 2 : 0);
    const address = (centre + 1) * 6 + 4;
    const sketch = { ...blank, grid, faceInks: { [address]: 5 } };
    const volume = computeVolume(sketch);
    const model = { ...item, sketch, paintProperties: { 1: { transparency: 2, reflection: 3, gloss: 4 } } };
    const blocky = createVoxelMesh(volume, material.clone(), { ...model, surface: undefined });
    const smooth = createVoxelMesh(volume, material.clone(), model);
    expect(smooth.faces).toEqual(blocky.faces);
    for (const key of ['uv', 'paintFinish']) {
        expect(smooth.mesh.geometry.attributes[key].array).toEqual(blocky.mesh.geometry.attributes[key].array);
    }
    const ray = new Raycaster(new Vector3(0, .25, -2), new Vector3(0, 0, 1));
    expect(ray.intersectObject(smooth.mesh)).toHaveLength(0);
    ray.ray.origin.x = .1;
    const hit = ray.intersectObject(smooth.mesh)[0];
    expect(smooth.faces[Math.floor(hit.faceIndex! / 2)]).toBe(address);
    expect(hit.point.z).toBeGreaterThan(-.3);
});

it('uses the same rest corners on a joint split across rigid pieces', () => {
    const grid = pin.grid.slice();
    grid[centre + 1] = 2;
    const part = {
        id: 'fin',
        name: 'Fin',
        axis: 'y' as const,
        blocks: [centre],
        pivot: centre,
        hidden: false,
        locked: false,
        travel: 1,
        light: '',
        ability: 'Manual' as const
    };
    const model = new CreationMesh({ ...item, sketch: { ...pin, overrides: { [centre + 1]: 2 } }, parts: [part] }, material);
    model.build();
    const corners = model.pieces.map(({ surface }) => {
        const index = surface.faces.findIndex((code) => code === centre * 6 + 1 || code === (centre + 1) * 6);
        expect(Array.from(surface.mesh.geometry.getAttribute('paintEdge').array.slice(index * 4, index * 4 + 4))).toEqual([0, 0, 0, 0]);
        return Array.from({ length: 4 }, (_, i) => surface.mesh.getVertexPosition(index * 4 + i, new Vector3()).applyMatrix4(surface.mesh.matrixWorld));
    });
    for (const point of corners[0]) {
        expect(Math.min(...corners[1].map((other) => point.distanceTo(other)))).toBeLessThan(.000001);
        expect(Math.abs(point.z)).toBeLessThan(.05);
    }
    const hidden = new CreationMesh({ ...item, sketch: { ...pin, grid }, parts: [{ ...part, hidden: true }] }, material);
    const remaining = hidden.pieces[0].surface.mesh.geometry;
    remaining.computeBoundingBox();
    expect(remaining.boundingBox!.getSize(new Vector3()).x).toBeCloseTo(.075);
    hidden.dispose();
    model.dispose();
});

it('aligns a sculpt footprint and marker ring to the actual target plane', () => {
    const model = new CreationMesh({ ...item, sketch: pin }, material);
    model.build();
    const markers = new BuildMarkers();
    const hit = { block: centre, face: 5, id: item.id };
    markers.show([{ ...hit, colour: '#fff' }], new Map([[item.id, model]]));
    const axis = new Vector3(0, 0, 1).applyQuaternion(markers.children[0].quaternion);
    expect(axis.z).toBeCloseTo(1);
    markers.show([], new Map());
    markers.showFootprint(model, { tool: 'Add', ink: 1, strength: 1, shape: 'Raise', mirror: 'Off', size: 1, hits: [hit] });
    const tile = markers.children.find((child) => child.visible);
    if (!(tile instanceof Mesh)) {
        throw Error('Missing visible footprint');
    }
    const position = tile.geometry.attributes.position;
    for (let i = 0; i < 4; i++) {
        expect(position.getZ(i)).toBeCloseTo(.0375);
        expect(Math.abs(position.getX(i))).toBeLessThan(.0375);
    }
    model.dispose();
});

it('keeps a single grain projection across all four corners of each styled face', () => {
    const paintProperties = { 1: { style: 'Painted wood' as const, transparency: 0, gloss: 0, reflection: 0 } };
    const { faces, mesh } = createVoxelMesh(computeVolume(pin), material.clone(), { ...item, sketch: pin, paintProperties });
    const projections = Array.from(mesh.geometry.attributes.paintAxis.array);
    expect(projections).toEqual(faces.flatMap((code) => Array(4).fill(Math.floor((code % 6) / 2))));
});

it('keeps every triangle outward-facing across all possible corner neighbourhoods', () => {
    // Pack the 256 two-by-two-by-two patterns three cells apart on a single grid.
    const overrides: Record<number, number> = {};
    for (let pattern = 0; pattern < 256; pattern++) {
        const base = 3 * (pattern % 16) + 64 * 3 * Math.floor(pattern / 16);
        for (let cell = 0; cell < 8; cell++) {
            if (pattern & (1 << cell)) {
                overrides[base + cell % 2 + 64 * ((cell >> 1) % 2) + 4096 * (cell >> 2)] = 1;
            }
        }
    }
    const sketch = { ...blank, depth: 2, overrides };
    const volume = computeVolume(sketch);
    const { mesh, faces } = createVoxelMesh(volume, material, { ...item, sketch });
    const axes = [[-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1]].map((v) => new Vector3(...v));
    const indices = mesh.geometry.index!;
    const vertex = (i: number) => mesh.getVertexPosition(indices.getX(i), new Vector3());
    let minimum = Infinity;
    for (let i = 0; i < indices.count; i += 3) {
        const a = vertex(i);
        const normal = vertex(i + 1).sub(a).cross(vertex(i + 2).sub(a));
        const outward = axes[faces[Math.floor(i / 6)] % 6];
        minimum = Math.min(minimum, normal.dot(outward));
    }
    expect(minimum).toBeGreaterThan(0);
    mesh.geometry.dispose();
});

it('lights the paper silhouette without outlining steps inside a rounded belly', () => {
    const grid = blank.grid.map((_, i) => Number(Math.abs(i % 64 - 32) <= 1 && Math.abs(Math.floor(i / 64) - 32) <= 1));
    const peak = grid.length + centre;
    const sketch = { ...blank, grid, depth: 2, overrides: { [peak - 1]: 0 } };
    const { mesh, faces } = createVoxelMesh(computeVolume(sketch), material.clone(), { ...item, sketch });
    function edge(block: number, face: number) {
        const index = faces.indexOf(block * 6 + face);
        expect(index).toBeGreaterThanOrEqual(0);
        const edge = mesh.geometry.getAttribute('paintEdge');
        return Array.from({ length: 4 }, (_, i) => Number(edge.getX(4 * index + i) > .35));
    }
    expect(edge(peak, 0)).toEqual([0, 0, 0, 0]);
    expect(edge(centre - 1, 0)).toEqual([1, 1, 1, 1]);
    expect(edge(centre - 1, 4)).toEqual([0, 1, 1, 0]);
    expect(edge(centre - 1, 5)).toEqual([1, 0, 0, 1]);
});

it('lights a punched opening exactly like an opening drawn on paper', () => {
    const grid = blank.grid.map((_, i) => Number(Math.abs(i % 64 - 32) <= 2 && Math.abs(Math.floor(i / 64) - 32) <= 2));
    const punched = { ...pin, grid, overrides: { [centre]: 0 } };
    const drawn = { ...pin, grid: grid.map((ink, i) => i === centre ? 0 : ink) };
    for (const sketch of [drawn, punched]) {
        const { mesh, faces } = createVoxelMesh(computeVolume(sketch), material.clone(), { ...item, sketch });
        const wall = faces.indexOf((centre - 1) * 6 + 1);
        expect(wall).toBeGreaterThanOrEqual(0);
        const light = mesh.geometry.getAttribute('paintEdge');
        for (let i = 0; i < 4; i++) {
            expect(light.getX(wall * 4 + i)).toBeGreaterThan(.35);
        }
    }
});

it('blends light across the flat terrace beside a step without moving its painted faces', () => {
    const grid = blank.grid.map((_, pixel) => Number(Math.abs(pixel % 64 - 32) < 6 && Math.abs(Math.floor(pixel / 64) - 32) < 6));
    const overrides: Record<number, number> = {};
    for (let row = 27; row <= 37; row++) {
        for (let x = 33; x <= 37; x++) {
            overrides[4096 * 5 + row * 64 + x] = 0;
        }
    }
    const sketch = { ...blank, grid, overrides };
    const { mesh, faces } = createVoxelMesh(computeVolume(sketch), material, { ...item, sketch });
    const start = faces.indexOf((5 * 4096 + centre - 1) * 6 + 5) * 4;
    expect(start).toBeGreaterThanOrEqual(0);
    const normals = mesh.geometry.attributes.normal;
    const slope = Array.from({ length: 4 }, (_, index) => normals.getX(start + index));
    expect(Math.max(...slope)).toBeGreaterThan(.05);
    expect(Math.min(...slope)).toBeCloseTo(0);
    mesh.geometry.dispose();
});
