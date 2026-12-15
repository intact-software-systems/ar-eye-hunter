import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ResidentActor } from '../../../../../apps/fjordfall/src/scene/residents/resident-actor.ts';

function pose(actor: ResidentActor, elapsed: number) {
    actor.react({ tick: 0, elapsed, reduced: false, night: false });
    return actor.face.root.getWorldPosition(new THREE.Vector3());
}

it('swims forward, eats the pellet and rests until the visitor leaves', () => {
    const skim = new ResidentActor('Skim');
    try {
        const start = pose(skim, Infinity);
        const pellet = skim.root.getObjectByName('Pellet')!;
        expect(pellet.visible).toBe(true);
        expect(pose(skim, 100).z).toBeGreaterThan(start.z + .4);
        expect(pellet.visible).toBe(false);
        expect(pose(skim, 200)).toEqual(pose(skim, 300));
        expect(pose(skim, Infinity)).toEqual(start);
        expect(pellet.visible).toBe(true);
    }
    finally {
        skim.dispose();
    }
});

it('crouches, springs above the ledge and lands higher than at takeoff', () => {
    const goat = new ResidentActor('Tumble');
    try {
        const start = pose(goat, Infinity);
        expect(pose(goat, 18).y).toBeLessThan(start.y - .1);
        const peak = pose(goat, 42);
        const landed = pose(goat, 90);
        expect(peak.y).toBeGreaterThan(landed.y + .25);
        expect(landed.y).toBeGreaterThan(start.y + .2);
    }
    finally {
        goat.dispose();
    }
});

it('sheds snow when greeted and remains luminous at night even with motion reduced', () => {
    const lantern = new ResidentActor('Glim');
    try {
        const snow = lantern.root.getObjectByName('Snow')!;
        const bulb = lantern.root.getObjectByName('Lantern');
        if (!(bulb instanceof THREE.Mesh)) {
            throw new Error('No lantern');
        }
        expect(snow.visible).toBe(true);
        const daylight = bulb.material.emissive.getHex();
        pose(lantern, 90);
        expect(snow.visible).toBe(false);
        lantern.react({ tick: 90, elapsed: 90, reduced: true, night: true });
        expect(snow.visible).toBe(true);
        expect(bulb.material.emissive.getHex()).toBeGreaterThan(daylight);
    }
    finally {
        lantern.dispose();
    }
});

it('carries the apple over the basket rim and drops it inside', () => {
    const beetle = new ResidentActor('Bramble');
    try {
        const apple = beetle.root.getObjectByName('Apple')!;
        const basket = beetle.root.getObjectByName('Basket')!;
        const destination = basket.getWorldPosition(new THREE.Vector3());
        const start = apple.getWorldPosition(new THREE.Vector3());
        expect(start.y).toBeLessThan(.25);
        expect(start.distanceTo(destination)).toBeGreaterThan(.8);
        pose(beetle, 55);
        expect(apple.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(destination.y + .45);
        pose(beetle, 120);
        expect(apple.getWorldPosition(new THREE.Vector3()).distanceTo(destination)).toBeLessThan(.14);
    }
    finally {
        beetle.dispose();
    }
});

it('rolls on the ground before spreading its wings and taking off', () => {
    const cart = new ResidentActor('Kite');
    try {
        const start = pose(cart, Infinity);
        const folded = new THREE.Box3().setFromObject(cart.root, true);
        const runway = pose(cart, 35);
        expect(runway.z).toBeGreaterThan(start.z + .35);
        expect(runway.y).toBeCloseTo(start.y);
        expect(pose(cart, 100).y).toBeGreaterThan(start.y + .3);
        const open = new THREE.Box3().setFromObject(cart.root, true);
        expect(open.max.x).toBeGreaterThan(folded.max.x + .22);
    }
    finally {
        cart.dispose();
    }
});
