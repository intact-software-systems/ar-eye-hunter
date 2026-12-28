import * as THREE from 'three';
import { expect, it } from 'vitest';

import { littleFjordVillage } from '../../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { VillageShore } from '../../../../../apps/fjordfall/src/scene/landscape/village-shore.ts';

const terrain = littleFjordVillage('test').terrain!;

it('leaves the path and exits clear on Low, then adds colour without rebuilding the bank', () => {
    const shore = new VillageShore(terrain);
    const group = new THREE.Group();
    group.add(shore);
    const bank = shore.getObjectByName('Mossy bank');
    if (!(bank instanceof THREE.InstancedMesh)) {
        throw Error('The bank should render in one draw');
    }
    expect(bank.count).toBeGreaterThan(30);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < bank.count; i++) {
        bank.getMatrixAt(i, matrix);
        const p = new THREE.Vector3().setFromMatrixPosition(matrix);
        expect(Math.abs(p.x)).toBeGreaterThan(2);
        expect(p.z < -2 || p.z > 4).toBe(true);
    }
    const flowers = shore.getObjectByName('Wildflowers')!;
    shore.draw({ level: 0, seconds: 0, reduced: false, night: false });
    expect(flowers.visible).toBe(false);
    shore.draw({ level: 2, seconds: 1, reduced: false, night: false });
    expect(flowers.visible).toBe(true);
    expect(bank.parent).toBe(shore);
    shore.dispose();
    expect(group.children).toHaveLength(0);
});

it('leaves static foam on Low and reduced motion, and removes it when the channel is filled', () => {
    const shore = new VillageShore(terrain);
    const view = { level: 0, seconds: 2, reduced: true, night: true };
    shore.draw(view);
    const current = shore.getObjectByName('Stream foam')!;
    expect(current.visible).toBe(true);
    const x = current.position.x;
    shore.draw({ ...view, seconds: 6 });
    expect(current.position.x).toBe(x);
    shore.draw({ ...view, seconds: 6, reduced: false });
    expect(current.position.x).not.toBe(x);
    const filled = new VillageShore({ ...terrain, edits: { ...terrain.edits, '0,-1,1': 'Wood' } });
    expect(filled.getObjectByName('Stream foam')).toBeUndefined();
    filled.dispose();
    shore.dispose();
});

it('lights only surviving landmarks at night when moved or deleted', () => {
    const shore = new VillageShore(terrain);
    const markers = new Map([['market', { root: new THREE.Group() }], ['port-light', { root: new THREE.Group() }]]);
    const shop = markers.get('market')!.root;
    shop.position.set(3, 0, -4);
    const lit: THREE.Vector3Like[] = [];
    const lamps = { lightDrawing: (position: THREE.Vector3Like) => lit.push(position) };
    shore.lightWindows(false, markers, lamps);
    expect(lit).toHaveLength(0);
    shore.lightWindows(true, markers, lamps);
    expect(lit).toHaveLength(1);
    expect(lit[0]).toMatchObject({ x: 3, z: -4 });
    shop.position.x = 8;
    shore.lightWindows(true, markers, lamps);
    expect(lit[1]?.x).toBe(8);
    markers.delete('market');
    shore.lightWindows(true, markers, lamps);
    expect(lit).toHaveLength(2);
    shore.dispose();
});
