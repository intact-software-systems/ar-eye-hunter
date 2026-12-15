import { expect, it } from 'vitest';

import {
    createLagoon,
    lagoonLantern,
    resolveLanternArrival
} from '../../../../apps/fjordfall/src/home/lagoon.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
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
