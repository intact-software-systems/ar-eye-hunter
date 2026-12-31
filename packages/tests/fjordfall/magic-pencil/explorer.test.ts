import * as THREE from 'three';
import { expect, it } from 'vitest';

import { Explorer } from '../../../../apps/fjordfall/magic-pencil/explorer.ts';

it('stands at adult scale with a narrow head above the shoulders and a pack projecting behind the torso', () => {
    const explorer = new Explorer();
    const bounds = new THREE.Box3().setFromObject(explorer.model, true);
    expect(bounds.max.y).toBeCloseTo(1.85, 1);
    expect(bounds.min.y).toBeCloseTo(0);

    const rear = new THREE.Vector3(0, 0, -1);
    const shoulder = new THREE.Raycaster(new THREE.Vector3(.24, 1.4, 1), rear);
    const besideHead = new THREE.Raycaster(new THREE.Vector3(.15, 1.74, 1), rear);
    const pack = new THREE.Raycaster(new THREE.Vector3(0, 1.22, 1), rear);
    expect(shoulder.intersectObject(explorer.model)).not.toHaveLength(0);
    expect(besideHead.intersectObject(explorer.model)).toHaveLength(0);
    expect(pack.intersectObject(explorer.model)[0].point.z).toBeGreaterThan(.29);
});

it('alternates the leading boot with one foot grounded and plants both on stopping', () => {
    const explorer = new Explorer();
    const leads = [];
    for (let frame = 0; frame < 30; frame++) {
        explorer.pose(frame / 30, true);
        const bounds = new THREE.Box3().setFromObject(explorer.model, true);
        expect(bounds.min.y).toBeCloseTo(0, 2);
        leads.push(toe(explorer, -.13) - toe(explorer, .13));
    }
    expect(Math.max(...leads)).toBeGreaterThan(.3);
    expect(Math.min(...leads)).toBeLessThan(-.3);

    explorer.pose(1, false);
    explorer.model.updateMatrixWorld();
    expect(toe(explorer, -.13)).toBeCloseTo(toe(explorer, .13));
});

function toe(explorer: Explorer, x: number) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, .12, -1), new THREE.Vector3(0, 0, 1));
    return ray.intersectObject(explorer.model)[0].point.z;
}
