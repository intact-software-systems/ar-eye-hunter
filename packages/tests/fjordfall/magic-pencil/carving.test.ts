import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ClayVolume } from '../../../../apps/fjordfall/living-clay/clay-volume.ts';
import { Carving } from '../../../../apps/fjordfall/magic-pencil/carving.ts';

it('keeps sculpted tips pickable and applies gold only where the brush meets the slate surface', () => {
    const volume = new ClayVolume();
    volume.pull({ x: .8, y: 0, z: 0 }, { x: 1.45, y: .4, z: 0 });
    const carving = new Carving();
    carving.show(volume, [], { awake: false });
    const tip = new THREE.Raycaster(new THREE.Vector3(1.4, .4, 2), new THREE.Vector3(0, 0, -1));
    expect(tip.intersectObject(carving.body)).not.toHaveLength(0);
    const before = surfaceColour(carving, new THREE.Vector3(0, .6, .8));
    expect(before.b).toBeGreaterThan(before.r);
    const blank = carving.body.geometry.getAttribute('color');
    let gold = 0;
    for (let i = 0; i < blank.count; i++) {
        if (blank.getX(i) > 4 * blank.getZ(i)) {
            gold++;
        }
    }
    expect(gold).toBe(0);

    carving.show(volume, [new THREE.Vector3(0, .6, .8)], { awake: false });
    const stroke = surfaceColour(carving, new THREE.Vector3(0, .6, .8));
    expect(stroke.r).toBeGreaterThan(stroke.g);
    expect(stroke.g).toBeGreaterThan(stroke.b);
    expect(stroke.r).toBeGreaterThan(.75);
    const belly = surfaceColour(carving, new THREE.Vector3(0, -.8, .6));
    expect(belly.b).toBeGreaterThan(.3);
    expect(belly.r).toBeGreaterThan(belly.b);
});

it('reveals eyes on waking and returns the carving to rest after flight', () => {
    const carving = new Carving();
    carving.show(new ClayVolume(), [], { awake: false });
    const awake = { awake: true, moving: false, flying: false };
    carving.pose(0, { ...awake, awake: false });
    expect(foremostColour(carving)).toBeUndefined();
    carving.pose(0, awake);
    const eye = foremostColour(carving);
    expect(eye?.r).toBeGreaterThan(.5);
    expect(eye?.g).toBeGreaterThan(eye?.b ?? 1);

    const resting = carving.model.position.y;
    carving.pose(.4, { ...awake, flying: true });
    expect(carving.model.position.y).toBeGreaterThan(resting + .2);
    carving.pose(0, awake);
    expect(carving.model.position.y).toBeCloseTo(resting);
    carving.pose(0, { ...awake, awake: false });
    expect(foremostColour(carving)).toBeUndefined();
});

function surfaceColour(carving: Carving, point: THREE.Vector3) {
    const ray = new THREE.Raycaster(point.clone().multiplyScalar(2), point.clone().negate());
    return hitColour(ray.intersectObject(carving.body)[0]);
}

function foremostColour(carving: Carving) {
    carving.model.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.ray.direction.set(0, 0, -1);
    const visible: THREE.Mesh[] = [];
    carving.model.traverseVisible((part) => {
        if (part instanceof THREE.Mesh && part !== carving.body) {
            visible.push(part);
        }
    });

    for (let x = .1; x < .55; x += .025) {
        for (let y = 0; y < .5; y += .025) {
            ray.ray.origin.set(x, y + carving.model.position.y, 2);
            const hit = ray.intersectObjects(visible, false)[0];
            if (hit && hitColour(hit).r > .5 && hit.distance < ray.intersectObject(carving.body)[0].distance) {
                return hitColour(hit);
            }
        }
    }
}

function hitColour(hit: THREE.Intersection) {
    if (!(hit.object instanceof THREE.Mesh) || !hit.face || !hit.barycoord) {
        throw new Error('Expected a hit on a coloured triangle');
    }
    const { a, b, c } = hit.face;
    const colours = hit.object.geometry.getAttribute('color');
    const colour = new THREE.Color().copy(hit.object.material.color);
    if (colours) {
        colour.multiply(
            new THREE.Color().fromBufferAttribute(colours, a).multiplyScalar(hit.barycoord.x)
                .add(new THREE.Color().fromBufferAttribute(colours, b).multiplyScalar(hit.barycoord.y))
                .add(new THREE.Color().fromBufferAttribute(colours, c).multiplyScalar(hit.barycoord.z))
        );
    }
    return colour;
}

it('keeps the body still while pulling the underside and settles on release', () => {
    const sculpt = new Carving();
    const volume = new ClayVolume();
    const rest = { awake: false, moving: false, flying: false };
    sculpt.show(volume, [], { awake: false });
    sculpt.pose(0, rest);
    const anchor = sculpt.model.position.y;
    volume.pull({ x: 0, y: -.94, z: 0 }, { x: 0, y: -1.5, z: 0 });
    sculpt.show(volume, [], { awake: false, held: true });
    sculpt.pose(0, rest);
    expect(sculpt.model.position.y).toBeCloseTo(anchor);
    sculpt.show(volume, [], { awake: false });
    sculpt.pose(0, rest);
    expect(sculpt.model.position.y).toBeGreaterThan(anchor + .25);
});
