import * as THREE from 'three';
import { expect, it } from 'vitest';

import type { WorldEffect } from '../../../../../apps/fjordfall/src/abilities/world-effect.ts';
import type { SoloFrame } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { FogLamps } from '../../../../../apps/fjordfall/src/scene/landscape/fog-lamps.ts';
import { WorldEffectDisplay } from '../../../../../apps/fjordfall/src/scene/world-effect/world-effect-display.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';

const pose = { id: 'shoe', x: 0, y: 0, z: 0, rx: 0, rz: 0, yaw: 0, animations: [], lit: false };
const camera = { x: 0, y: 2, z: 6, yaw: 0, pitch: 0 };
const view = { terrain: undefined, level: 1, reduced: false };

function frame(kind: WorldEffect, tick: number, source = pose): Pick<SoloFrame, 'camera' | 'effect' | 'tick' | 'poses'> {
    return {
        camera,
        tick,
        poses: [source],
        effect: { kind, source: 'shoe', startTick: 0, endTick: 720, radius: 4 }
    };
}

function positions(display: WorldEffectDisplay) {
    const points: THREE.Vector3[] = [];
    display.updateMatrixWorld();
    display.traverseVisible((node) => {
        if (node instanceof THREE.InstancedMesh) {
            const transform = new THREE.Matrix4();
            for (let i = 0; i < node.count; i++) {
                node.getMatrixAt(i, transform);
                points.push(new THREE.Vector3().setFromMatrixPosition(transform).applyMatrix4(node.matrixWorld));
            }
        }
    });
    return points;
}

it.each(['Stars', 'Open flowers', 'Warmth', 'Call companion', 'Rain', 'Rainbow trail'] as const)(
    'keeps %s local and still on reduced motion, clearing immediately on stop or lost source',
    (kind) => {
        const display = new WorldEffectDisplay(new FogLamps());
        const calm = { ...view, level: 0, reduced: true };
        const moved = { ...pose, x: 9, z: 7 };
        const active = frame(kind, 60, moved);
        display.draw(active, calm);
        const marks = positions(display);
        expect(marks.length).toBeGreaterThan(0);
        expect(marks.every((point) => Math.hypot(point.x - 9, point.z - 7) <= 4)).toBe(true);
        display.draw({ ...active, tick: 200 }, calm);
        expect(positions(display)).toEqual(marks);
        display.draw({ ...active, poses: [] }, calm);
        expect(positions(display)).toEqual([]);
        display.draw(active, calm);
        display.draw({ ...active, effect: undefined }, calm);
        expect(positions(display)).toEqual([]);
    }
);

it('leaves a coloured wake in flight, freezes on pause and discards history after a jump or rewind', () => {
    const display = new WorldEffectDisplay(new FogLamps());
    for (let tick = 0; tick <= 12; tick++) {
        display.draw(frame('Rainbow trail', tick, { ...pose, x: tick / 4, y: 8 + tick / 10 }), view);
    }
    const flight = positions(display);
    expect(flight.some((point) => point.x < 1 && point.y > 8)).toBe(true);
    display.draw(frame('Rainbow trail', 12, { ...pose, x: 3, y: 9.2 }), view);
    expect(positions(display)).toEqual(flight);
    display.draw(frame('Rainbow trail', 13, pose), view);
    expect(positions(display).every((point) => point.y < 4)).toBe(true);
    display.draw(frame('Rainbow trail', 4), view);
    const fresh = new WorldEffectDisplay(new FogLamps());
    fresh.draw(frame('Rainbow trail', 4), view);
    expect(positions(display)).toEqual(positions(fresh));
});

it('projects warmth on land even with four lamps in use and removes the glow on reset', () => {
    const lamps = new FogLamps();
    const display = new WorldEffectDisplay(lamps);
    for (let i = 0; i < 4; i++) {
        lamps.lightDrawing({ ...pose, x: i }, '#ffffff');
    }
    display.draw(frame('Warmth', 15), view);
    expect(lamps.children).toHaveLength(4);
    const ray = new THREE.Raycaster(new THREE.Vector3(.85, .5, 0), new THREE.Vector3(0, -1, 0));
    const illuminated = () => {
        let lit = false;
        display.traverseVisible((node) => {
            if (node instanceof THREE.Mesh && node.material.blending === THREE.AdditiveBlending) {
                const surface = new THREE.Mesh(node.geometry, node.material);
                lit ||= ray.intersectObject(surface).length > 0;
            }
        });
        return lit;
    };
    expect(illuminated()).toBe(true);
    expect(ray.intersectObject(display)).toHaveLength(0);
    display.reset();
    expect(illuminated()).toBe(false);
});

it('opens flowers on land without planting on water', () => {
    const display = new WorldEffectDisplay(new FogLamps());
    const terrain = createTerrain('Blank world', 256, 1);
    const bank = { ...view, terrain };
    display.draw(frame('Open flowers', 0), bank);
    const buds = positions(display);
    display.draw(frame('Open flowers', 120), bank);
    expect(positions(display)).not.toEqual(buds);
    display.draw(frame('Open flowers', 120, { ...pose, x: 10, z: -13 }), view);
    expect(positions(display).every((point) => point.y > 0.4)).toBe(true);
});

it('fans the moving rainbow out on both sides of a wide drawing, clear of its silhouette', () => {
    const display = new WorldEffectDisplay(new FogLamps());
    for (let tick = 0; tick <= 25; tick++) {
        display.draw(frame('Rainbow trail', tick, { ...pose, z: (25 - tick) * .13 }), view);
    }
    const wake = positions(display).filter((point) => point.z > .6);
    for (const side of [-1, 1]) {
        const flank = wake.filter((point) => side * point.x > 1.5 && point.y > 1);
        expect(flank.length).toBeGreaterThan(4);
    }
    expect(wake.every((point) => Math.hypot(point.x, point.z) < 4)).toBe(true);
});
