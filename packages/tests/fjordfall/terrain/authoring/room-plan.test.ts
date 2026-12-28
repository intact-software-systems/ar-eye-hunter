import { expect, it } from 'vitest';
import { starter, starterPatterns } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { defaultRoom, roomPlan } from '../../../../../apps/fjordfall/src/terrain/authoring/room-plan.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('home'), sketch: starter(starterPatterns.House), terrain: createTerrain('Grasslands', 256, 715) };
const center = { x: 0, y: 0, z: 4 };
it('takes a house drawing through the front door and back', () => {
    const plan = roomPlan(world, center, defaultRoom);
    expect(plan.issue).toBe('');
    expect(validateWorld(plan.world)).toEqual([]);
    expect(world.terrain.edits).toEqual({});
    expect(plan.world.sketch).toEqual(world.sketch);
    expect(plan.world.terrain?.edits['0,0,4']).toBeUndefined();
    expect(plan.world.terrain?.edits['0,3,4']).toBe('Wood');
    const play = new SoloPlay(plan.world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 170; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(3);
    expect(frame.camera.y).toBeLessThan(2);
    for (let i = 0; i < 170; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(frame.camera.z).toBeGreaterThan(8);
});
it('checks the entire plot before overwriting a previous home or spawn', () => {
    const first = roomPlan(world, center, defaultRoom);
    expect(roomPlan(first.world, center, defaultRoom).issue).toBeTruthy();
    expect(roomPlan(world, { ...center, z: 11 }, defaultRoom).issue).toBeTruthy();
});

it('keeps side windows open and leaves a clear exit beside the bed drawing', () => {
    const plan = roomPlan(world, center, { ...defaultRoom, windows: true, bed: true });
    expect(plan.issue).toBe('');
    expect(validateWorld(plan.world)).toEqual([]);
    const bed = plan.world.objects[0];
    expect(bed.name).toBe('Bed');
    expect(bed.solid).toBe(false);
    expect(plan.world.terrain?.edits['-4,1,1']).toBeUndefined();
    expect(plan.world.terrain?.edits['-4,0,1']).toBe('Wood');
});

it('respects the custom spawn and keeps even a wide bed in the room', () => {
    const game = { spawn: { x: 0, z: 0 }, objectives: [], goal: 0, teams: false, seconds: 0, instructions: '' };
    expect(roomPlan({ ...world, game }, center, defaultRoom).issue).toBeTruthy();
    const bed = roomPlan(world, center, { ...defaultRoom, bed: true }).world.objects[0];
    expect(bed.x).toBeGreaterThanOrEqual(-1);
});

it.each(['Treehouse', 'Cellar', 'Castle'] as const)('walks up or down to a %s and back', (style) => {
    const plan = roomPlan(world, center, { ...defaultRoom, style, width: 12 });
    expect(plan.issue).toBe('');
    expect(validateWorld(plan.world)).toEqual([]);
    const play = new SoloPlay(plan.world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 150; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(4);
    expect(frame.camera.y).toBeCloseTo(style === 'Treehouse' ? 4.6 : style === 'Cellar' ? -1.4 : 1.6, 0);
    for (let i = 0; i < 160; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(frame.camera.z).toBeGreaterThan(8);
    if (style === 'Castle') {
        expect(plan.world.terrain?.edits['-6,10,-2']).toBe('Rock');
    }
});
it('shows how to widen the front door for a giant', () => {
    const wide = starter(['Y'.repeat(12)]);
    const owl = { ...createObject({ ...world, sketch: wide }, 'owl', { x: 9, z: 4 }), name: 'Owl' };
    const plot = { ...world, objects: [owl] };
    const room = { ...defaultRoom, occupant: 'owl' };
    expect(roomPlan(plot, center, room).issue).toMatch(/wider/);
    expect(roomPlan(plot, center, { ...room, door: 4 }).issue).toBe('');
});
it('paints a two-sided open window and its frame on both walls', () => {
    const plan = roomPlan(world, center, { ...defaultRoom, panes: ['Snow', 'Leaves', 'Snow', 'Air', 'Air', 'Air'] });
    expect(plan.issue).toBe('');
    const edits = plan.world.terrain!.edits;
    for (const x of [-4, 3]) {
        expect(edits[x + ',2,1']).toBe('Leaves');
        expect(edits[x + ',2,2']).toBe('Snow');
        expect(edits[x + ',1,2']).toBeUndefined();
    }
});
it.each(['Treehouse', 'Cellar'] as const)('walks both ways on a long %s ramp', (style) => {
    const ramp = { ...defaultRoom, style, approach: 'Ramp' as const };
    expect(roomPlan(world, center, ramp).issue).toMatch(/spawn/);
    const plan = roomPlan(world, { ...center, z: 1 }, ramp);
    expect(plan.issue).toBe('');
    expect(validateWorld(plan.world)).toEqual([]);
    const play = new SoloPlay(plan.world);
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 205; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.camera.z).toBeLessThan(1);
    expect(frame.camera.y).toBeCloseTo(style === 'Treehouse' ? 4.6 : -1.4, 0);
    for (let i = 0; i < 202; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(frame.camera.z).toBeGreaterThan(8);
    expect(frame.camera.y).toBeCloseTo(1.6, 0);
});
