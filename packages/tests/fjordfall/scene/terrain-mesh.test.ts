import * as THREE from 'three';
import { expect, it } from 'vitest';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/landscape/terrain-mesh.ts';
import { baseLevel, createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';

it('picks the transparent lagoon surface above an opaque seabed', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { water } = lagoonSites(terrain, { radius: 2, height: 1.5 })[0];
    const mesh = new TerrainMesh();
    mesh.update(terrain, water, 0);
    mesh.buildNext();
    const ray = new THREE.Raycaster(new THREE.Vector3(water.x, 10, water.z), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObjects<THREE.Mesh>(mesh.children);
    const surface = hits[0];
    expect(surface.point.y).toBeCloseTo(0);
    const materials = [surface.object.material].flat();
    expect(materials[surface.face!.materialIndex]).toMatchObject({ transparent: true, depthWrite: false });
    const floor = hits.find((hit) => hit.point.y < 0)!;
    expect([floor.object.material].flat()[floor.face!.materialIndex].transparent).toBe(false);
    mesh.dispose();
});

function column(depth: number) {
    const edits: Record<string, 'Water' | 'Sand'> = { '4,-1,4': 'Sand' };
    for (let y = 1; y <= depth; y++) {
        edits['4,-' + y + ',4'] = 'Water';
    }
    edits['4,-' + (depth + 1) + ',4'] = 'Sand';
    const terrain = { ...createTerrain('Archipelago', 256, 715), edits };
    const mesh = new TerrainMesh();
    mesh.update(terrain, { x: 4, z: 4 }, 0);
    mesh.buildNext();
    const ray = new THREE.Raycaster(new THREE.Vector3(4.5, 10, 4.5), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObjects<THREE.Mesh>(mesh.children);
    function colour(y: number) {
        const hit = hits.find((h) => h.point.y === y)!;
        return new THREE.Color().fromBufferAttribute(hit.object.geometry.getAttribute('color'), hit.face!.a);
    }
    const surface = colour(0), floor = colour(-depth);
    mesh.dispose();
    return { surface, floor };
}

it('distinguishes deep channels from shallows and keeps uncovered sand warm', () => {
    const beach = column(0), shallow = column(1), deep = column(7);
    expect(beach.floor.r).toBeGreaterThan(beach.floor.g);
    expect(shallow.floor.g).toBeGreaterThan(shallow.floor.r);
    expect(shallow.surface.g).toBeGreaterThan(deep.surface.g * 1.5);
    expect(deep.surface.b).toBeGreaterThan(deep.surface.g);
    expect(deep.floor.b).toBeGreaterThan(deep.floor.g);
    expect(deep.floor.g).toBeLessThan(shallow.floor.g * .5);
});

it('shades deep unedited water without walking every buried water cell', () => {
    const base = createTerrain('Archipelago', 256, 715);
    let buried = 0;
    const edits = new Proxy(base.edits, {
        get(target, key) {
            const [x, y, z] = String(key).split(',').map(Number);
            if (y <= -4 && y >= baseLevel(base, x, z) + 2) {
                buried++;
            }
            return Reflect.get(target, key);
        }
    });
    const mesh = new TerrainMesh();
    mesh.update({ ...base, edits }, { x: -40, z: 27 }, 0);
    mesh.buildNext();
    mesh.dispose();
    expect(buried).toBe(0);
});

it('matches the scanned column colours when an edit leaves actual water depth unchanged', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const position = { x: -40, z: 27 };
    const level = baseLevel(terrain, position.x, position.z);
    expect(level).toBeLessThan(-1);
    function colours(edits: typeof terrain.edits) {
        const mesh = new TerrainMesh();
        mesh.update({ ...terrain, edits }, position, 0);
        mesh.buildNext();
        const result: number[][] = [];
        mesh.traverse((node) => {
            if (node instanceof THREE.Mesh) {
                result.push(Array.from(node.geometry.getAttribute('color').array));
            }
        });
        expect(result).toHaveLength(2);
        mesh.dispose();
        return result;
    }
    expect(colours({ '-40,-1,27': 'Water' })).toEqual(colours({}));
});

it('shades only the sheltered corners by a wall beyond the loaded chunk, leaving water transparent to light', () => {
    const base = createTerrain('Blank world', 256, 0);
    const mesh = new TerrainMesh();
    function top(edits: typeof base.edits) {
        mesh.update({ ...base, edits }, { x: 15, z: 4 }, 0);
        mesh.buildNext();
        const ray = new THREE.Raycaster(new THREE.Vector3(15.5, 5, 4.5), new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObjects<THREE.Mesh>(mesh.children)[0];
        expect(hit.point.y).toBe(0);
        const geometry = hit.object.geometry;
        const position = geometry.getAttribute('position');
        const color = geometry.getAttribute('color');
        const corners = new Map<string, number>();
        const start = hit.faceIndex! - hit.faceIndex! % 2;
        for (let i = start * 3; i < start * 3 + 6; i++) {
            const index = geometry.index!.getX(i);
            corners.set([position.getX(index), position.getZ(index)].join(','), color.getY(index));
        }
        expect(corners.size).toBe(4);
        return corners;
    }
    const open = top({});
    const wall = top({ '16,0,4': 'Wood' });
    const nook = top({ '16,0,4': 'Wood', '15,0,5': 'Rock' });
    const diagonal = top({ '16,0,5': 'Rock' });
    expect(wall.get('16,4')).toBeLessThan(open.get('16,4')! * .9);
    expect(wall.get('15,4')).toEqual(open.get('15,4'));
    expect(nook.get('16,5')).toBeLessThan(wall.get('16,5')!);
    expect(diagonal.get('16,5')).toBeLessThan(open.get('16,5')!);
    expect(diagonal.get('16,4')).toEqual(open.get('16,4'));
    expect(top({ '16,0,4': 'Water' })).toEqual(open);
    expect(top({})).toEqual(open);
    mesh.dispose();
});

it('projects ripple light onto open pools and excludes water capped by solid rock', () => {
    const terrain = {
        ...createTerrain('Blank world', 256, 1),
        edits: {
            '4,0,4': 'Sand',
            '4,1,4': 'Water',
            '4,2,4': 'Rock',
            '5,0,4': 'Sand',
            '5,1,4': 'Water',
            '5,2,4': 'Air'
        } as const
    };
    const mesh = new TerrainMesh();
    try {
        mesh.update(terrain, { x: 4, z: 4 }, 0);
        mesh.buildNext();
        function litDepth(x: number) {
            const ray = new THREE.Raycaster(new THREE.Vector3(x, 1.5, 4.5), new THREE.Vector3(0, -1, 0));
            const [floor] = ray.intersectObjects<THREE.Mesh>(mesh.children);
            expect(floor.point.y).toBe(1);
            return floor.object.geometry.getAttribute('waterDepth').getX(floor.face!.a);
        }
        expect(litDepth(5.5)).toBe(1);
        expect(litDepth(4.5)).toBe(0);
    }
    finally {
        mesh.dispose();
    }
});
