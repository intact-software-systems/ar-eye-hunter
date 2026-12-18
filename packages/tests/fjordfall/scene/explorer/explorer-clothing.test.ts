import * as THREE from 'three';
import { expect, it } from 'vitest';

import { explorerLooks, explorerOptions, type Explorer } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { wearSlots, type WearSlot } from '../../../../../apps/fjordfall/src/controls/explorer/wearable.ts';
import { colours } from '../../../../../apps/fjordfall/src/drawing/palette.ts';
import { ExplorerModel } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';

const art = { width: 2, height: 2, inks: [4, 0, 2, 9] };

function dress(wear: Explorer['wear']) {
    return new ExplorerModel({ ...explorerLooks.Fox, wear });
}

function pieces(model: ExplorerModel, slot: WearSlot) {
    return model.getObjectsByProperty('name', slot);
}

it.each(wearSlots)('wears the coloured silhouette of my drawing on %s', (slot) => {
    const model = dress({ [slot]: art });
    const worn = pieces(model, slot);
    expect(worn).toHaveLength(slot === 'Boots' || slot === 'Wings' ? 2 : 1);
    for (const piece of worn) {
        expect(piece).toBeInstanceOf(THREE.InstancedMesh);
        const mesh = piece as THREE.InstancedMesh;
        const color = new THREE.Color();
        const matrix = new THREE.Matrix4();
        const positions = [4, 2, 9].map((ink, i) => {
            mesh.getColorAt(i, color);
            expect(color.getHexString()).toEqual(colours[ink - 1].slice(1));
            mesh.getMatrixAt(i, matrix);
            return new THREE.Vector3().setFromMatrixPosition(matrix);
        });
        const [red, gold, pine] = positions;
        expect(red.y).toBeGreaterThan(gold.y);
        expect(gold.x).toBeCloseTo(red.x);
        expect(pine.y).toBeCloseTo(gold.y);
        if (slot !== 'Wings') {
            // Front faces -Z, the back faces +Z.
            expect(Math.sign(pine.x - gold.x)).toBe(slot === 'Cape' || slot === 'Backpack' || slot === 'Tail' ? 1 : -1);
        }
    }
});

it('keeps the boots on opposite feet in motion and the mask on the turning head', () => {
    const model = dress({ Boots: art, Face: art });
    const [left, right] = pieces(model, 'Boots');
    const [face] = pieces(model, 'Face');
    const eyes = model.getObjectByName('Eyes')!;
    expect(face.parent).toBe(eyes.parent);
    const initial = face.getWorldPosition(new THREE.Vector3());
    model.pose(.2, { walking: true, reduced: false, gesture: { name: 'Wave', progress: .32 } });
    expect(face.getWorldPosition(new THREE.Vector3()).distanceTo(initial)).toBeGreaterThan(.04);
    const toe = left.getWorldPosition(new THREE.Vector3());
    const other = right.getWorldPosition(new THREE.Vector3());
    expect(toe.x * other.x).toBeLessThan(0);
    expect(Math.abs(toe.z - other.z)).toBeGreaterThan(.05);
});

it('flaps mirrored wings at the shoulders and lets the cape sway, freezing both in reduced motion', () => {
    const model = dress({ Wings: art, Cape: art });
    function sample(time: number, reduced: boolean) {
        model.pose(time, { walking: false, reduced });
        const [left, right] = pieces(model, 'Wings').map((piece) => new THREE.Box3().setFromObject(piece).getCenter(new THREE.Vector3()));
        expect(left.x).toBeCloseTo(-right.x);
        expect(left.z).toBeCloseTo(right.z);
        expect(left.y).toBeCloseTo(right.y);
        return [left.y, new THREE.Box3().setFromObject(pieces(model, 'Cape')[0]).max.z];
    }
    const start = sample(0, false);
    const end = sample(.5, false);
    expect(end[0]).not.toBeCloseTo(start[0]);
    expect(end[1]).not.toBeCloseTo(start[1]);
    expect(sample(1, true)).toEqual(sample(2, true));
});

it('fits a complete outfit inside the mobile preview without sinking below the floor', () => {
    for (const body of explorerOptions.body) {
        const model = new ExplorerModel({ ...explorerLooks.Fox, body, wear: { Face: art, Helmet: art, Badge: art, Wings: art, Backpack: art, Boots: art } });
        for (let i = 0; i < 30; i++) {
            model.pose(i / 15, { walking: true, reduced: false });
            const bounds = new THREE.Box3().setFromObject(model);
            expect(bounds.min.y).toBeGreaterThanOrEqual(-.0001);
            expect(bounds.max.y).toBeLessThan(2.4);
            expect(Math.max(bounds.max.x, -bounds.min.x)).toBeLessThan(1.15);
        }
    }
});

it('replaces the stock pack or tank while preserving the stored choice', () => {
    for (const gear of ['Pack', 'Tank'] as const) {
        const design = { ...explorerLooks.Summit, gear, wear: { Backpack: art } };
        const model = new ExplorerModel(design);
        const coat = pieces(model, 'Backpack')[0].parent!.children[0] as THREE.InstancedMesh;
        const plain = dress({ Backpack: art });
        const bare = pieces(plain, 'Backpack')[0].parent!.children[0] as THREE.InstancedMesh;
        expect(coat.count).toBe(bare.count);
        expect(design.gear).toBe(gear);
    }
});

it('keeps the custom artwork visible on the worn side of the outfit', () => {
    const solid = { width: 1, height: 1, inks: [4] };
    for (const back of ['Cape', 'Backpack']) {
        const model = dress({ Helmet: solid, Face: solid, Badge: solid, Boots: solid, Wings: solid, [back]: solid });
        model.updateMatrixWorld(true);
        for (const slot of wearSlots) {
            for (const piece of pieces(model, slot)) {
                const point = new THREE.Box3().setFromObject(piece).getCenter(new THREE.Vector3());
                const front = slot === 'Cape' || slot === 'Backpack' || slot === 'Wings' ? 1 : -1;
                const ray = new THREE.Raycaster(point.add(new THREE.Vector3(0, 0, 2 * front)), new THREE.Vector3(0, 0, -front));
                expect(ray.intersectObject(model)[0].object.name).toBe(slot);
            }
        }
    }
});

it('keeps sparse boot art above the sole and legible on both toes and heels', () => {
    const model = dress({ Boots: art });
    model.updateMatrixWorld(true);
    const [shoe] = pieces(model, 'Boots');
    const height = new THREE.Box3().setFromObject(shoe).min.y;
    expect(height).toBeGreaterThan(1.2 * .04);
    for (const side of [-1, 1]) {
        const point = shoe.localToWorld(new THREE.Vector3(-side * 1.15, -1.15, side * 12));
        const ray = new THREE.Raycaster(point, new THREE.Vector3(0, 0, -side));
        const hit = ray.intersectObject(model)[0];
        expect(hit.object.name).toBe('Boots');
        const colour = new THREE.Color();
        (hit.object as THREE.InstancedMesh).getColorAt(hit.instanceId!, colour);
        expect(colour.getHexString()).toBe(colours[1].slice(1));
    }
});
