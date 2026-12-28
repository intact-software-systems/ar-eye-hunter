import * as THREE from 'three';
import { expect, it } from 'vitest';

import { ResidentActor } from '../../../../../apps/fjordfall/src/scene/residents/resident-actor.ts';

function pose(actor: ResidentActor, tick: number, elapsed = tick) {
    actor.react({ tick, elapsed, reduced: false, night: false });
    return actor.face.root.getWorldPosition(new THREE.Vector3());
}

it('swims forward, eats the pellet and returns to a fresh pellet', () => {
    const skim = new ResidentActor('Skim');
    try {
        const start = pose(skim, 0, Infinity);
        const pellet = skim.root.getObjectByName('Pellet')!;
        expect(pellet.visible).toBe(true);
        expect(pose(skim, 100).z).toBeGreaterThan(start.z + .4);
        expect(pellet.visible).toBe(false);
        expect(pose(skim, 260).distanceTo(start)).toBeLessThan(.001);
        expect(pellet.visible).toBe(true);
        pose(skim, 390);
        expect(pellet.visible).toBe(false);
    }
    finally {
        skim.dispose();
    }
});

it('crouches, springs above the ledge and lands higher than at takeoff', () => {
    const goat = new ResidentActor('Tumble');
    try {
        const start = pose(goat, 0, Infinity);
        expect(pose(goat, 18).y).toBeLessThan(start.y - .1);
        const peak = pose(goat, 42);
        const landed = pose(goat, 90);
        expect(pose(goat, 270).x).toBeCloseTo(start.x);
        expect(pose(goat, 342).y).toBeGreaterThan(landed.y + .25);
        expect(peak.y).toBeGreaterThan(landed.y + .25);
        expect(landed.y).toBeGreaterThan(start.y + .2);
    }
    finally {
        goat.dispose();
    }
});

it('sheds snow repeatedly and remains luminous at night even with motion reduced', () => {
    const lantern = new ResidentActor('Glim');
    try {
        const snow = lantern.root.getObjectByName('Snow')!;
        const bulb = lantern.root.getObjectByName('Lantern');
        if (!(bulb instanceof THREE.Mesh)) {
            throw new Error('No lantern');
        }
        expect(snow.visible).toBe(true);
        const daylight = bulb.material.emissive.getHex();
        pose(lantern, 90, Infinity);
        expect(snow.visible).toBe(false);
        expect(bulb.material.emissive.getHex()).toBeGreaterThan(daylight);
        pose(lantern, 270);
        expect(snow.visible).toBe(true);
        pose(lantern, 390);
        expect(snow.visible).toBe(false);
        lantern.react({ tick: 90, elapsed: Infinity, reduced: true, night: true });
        expect(snow.visible).toBe(true);
        expect(bulb.material.emissive.getHex()).toBeGreaterThan(daylight);
    }
    finally {
        lantern.dispose();
    }
});

it('lifts the apple and wheels together, then returns the cart to the ground', () => {
    const beetle = new ResidentActor('Bramble');
    try {
        const apple = beetle.root.getObjectByName('Apple')!;
        const wheels = apple.getObjectsByProperty('name', 'Wheel');
        expect(wheels.length).toBeGreaterThanOrEqual(2);
        const bounds = () => new THREE.Box3().setFromObject(apple, true);
        const parked = bounds();
        expect(parked.min.y).toBeCloseTo(0);
        pose(beetle, 55);
        expect(bounds().min.y).toBeGreaterThan(.45);
        pose(beetle, 110);
        expect(bounds().min.x).toBeGreaterThan(parked.max.x);
        expect(bounds().min.y).toBeCloseTo(0);
        pose(beetle, 260);
        expect(bounds()).toEqual(parked);
        pose(beetle, 355);
        expect(bounds().min.y).toBeGreaterThan(.45);
    }
    finally {
        beetle.dispose();
    }
});

it('rolls on the ground before spreading its wings and taking off', () => {
    const cart = new ResidentActor('Kite');
    try {
        const start = pose(cart, 0, Infinity);
        const folded = new THREE.Box3().setFromObject(cart.root, true);
        const runway = pose(cart, 35, Infinity);
        expect(runway.z).toBeGreaterThan(start.z + .35);
        expect(runway.y).toBeCloseTo(start.y);
        expect(pose(cart, 100).y).toBeGreaterThan(start.y + .3);
        const open = new THREE.Box3().setFromObject(cart.root, true);
        expect(pose(cart, 220)).toEqual(start);
        expect(pose(cart, 270)).toEqual(start);
        expect(pose(cart, 400, Infinity).y).toBeGreaterThan(start.y + .3);
        expect(open.max.x).toBeGreaterThan(folded.max.x + .22);
    }
    finally {
        cart.dispose();
    }
});

it.each(['Skim', 'Tumble', 'Kite', 'Bramble', 'Glim'] as const)('keeps %s moving continuously when a visitor arrives or leaves', (name) => {
    const actor = new ResidentActor(name);
    try {
        let previous = pose(actor, 0, Infinity);
        let travel = 0;
        for (let tick = 1; tick <= 600; tick++) {
            const elapsed = tick >= 45 && tick < 390 ? tick - 45 : Infinity;
            const current = pose(actor, tick, elapsed);
            const distance = current.distanceTo(previous);
            expect(distance).toBeLessThan(.12);
            travel += distance;
            previous = current;
        }
        expect(travel).toBeGreaterThan(.1);
    }
    finally {
        actor.dispose();
    }
});

it('lights up at noon on approach even during a rest with motion reduced', () => {
    const actor = new ResidentActor('Glim');
    try {
        const bulb = actor.root.getObjectByName('Lantern');
        if (!(bulb instanceof THREE.Mesh)) {
            throw new Error('No lantern');
        }
        for (const reduced of [false, true]) {
            actor.react({ tick: 265, elapsed: Infinity, night: false, reduced });
            const daylight = bulb.material.emissive.getHex();
            actor.react({ tick: 265, elapsed: 20, night: false, reduced });
            expect(bulb.material.emissive.getHex()).toBeGreaterThan(daylight);
        }
    }
    finally {
        actor.dispose();
    }
});
