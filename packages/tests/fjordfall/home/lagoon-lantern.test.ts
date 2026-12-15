import { expect, it } from 'vitest';

import {
    createLagoon,
    lagoonLantern,
    resolveLanternArrival
} from '../../../../apps/fjordfall/src/home/lagoon.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { groundLevel, terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';

it('keeps the lamp on dry ground and lets the trout visit, leave and return without input', () => {
    const world = createLagoon();
    const initial = new SoloPlay(world).advance(0, idleInput);
    expect(Math.abs(Math.cos(initial.poses[0].yaw - initial.camera.yaw))).toBeGreaterThan(.6);
    expect(world.objects.map((item) => item.id)).toEqual(['trout']);
    expect(groundLevel(world.terrain, lagoonLantern)).toBe(0);
    expect(terrainCell(world.terrain, { x: Math.floor(lagoonLantern.x), z: Math.floor(lagoonLantern.z), y: -1 })).not.toBe('Water');
    const play = new SoloPlay(world);
    let arrival: number | undefined;
    const changes = [];
    for (let i = 0; i < 720; i++) {
        const frame = play.advance(1 / 60, idleInput);
        const next = resolveLanternArrival(frame, arrival);
        if (next !== undefined && frame.tick - next < 30) {
            expect(Math.abs(Math.cos(frame.poses[0].yaw - frame.camera.yaw))).toBeGreaterThan(.6);
        }
        if (next !== arrival) {
            changes.push(next === undefined ? 'left' : 'lit');
        }
        arrival = next;
    }
    expect(changes.slice(0, 3)).toEqual(['lit', 'left', 'lit']);
});

it('lights once per directed approach and stays lit until the controlled swimmer leaves', () => {
    const play = new SoloPlay(createLagoon());
    for (let i = 0; i < 24; i++) {
        play.advance(1 / 60, idleInput);
    }
    let arrival: number | undefined;
    const changes = [];
    for (const move of [1, -1, 1]) {
        for (let i = 0; i < 240; i++) {
            const frame = play.advance(1 / 60, { ...idleInput, move }, { id: 'trout', mode: 'Become' });
            const next = resolveLanternArrival(frame, arrival);
            if (next !== arrival) {
                changes.push(next === undefined ? 'left' : 'lit');
            }
            arrival = next;
        }
    }
    expect(changes).toEqual(['lit', 'left', 'lit']);
});

it.each([[390 / 844, 11], [390 / 844, 24], [1100 / 700, 11], [1100 / 700, 24]])('frames a straight approach at aspect %s after %s ticks', (aspect, ticks) => {
    const play = new SoloPlay(createLagoon());
    for (let i = 0; i < ticks; i++) {
        play.advance(1 / 60, idleInput);
    }
    const view = { id: 'trout', mode: 'Become' as const, landmark: lagoonLantern };
    const input = { ...idleInput, aspect, move: 1 };
    for (let i = 0; i < 240; i++) {
        const frame = play.advance(1 / 60, input, view);
        const { camera } = frame;
        const planes = frustum({ ...camera, aspect: aspect * .9 });
        for (const side of [-1, 1]) {
            const tip = { x: lagoonLantern.x + side - camera.x, y: 3.6 - camera.y, z: lagoonLantern.z - camera.z };
            expect(planes.every((plane) => plane(tip) > 0)).toBe(true);
        }
        if (resolveLanternArrival(frame, undefined) !== undefined) {
            return;
        }
    }
    throw new Error('The trout never reached the light');
});
