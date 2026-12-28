import { expect, it } from 'vitest';

import { defaults, setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { instantiate } from '../../../../../apps/fjordfall/src/games/templates.ts';
import { performAbility } from '../../../../../apps/fjordfall/src/play/actions/perform-ability.ts';
import { explorerActivity } from '../../../../../apps/fjordfall/src/play/explorer-activity.ts';
import { advanceSolo } from '../../../../../apps/fjordfall/src/play/session/advance-solo.ts';
import { setCompanion } from '../../../../../apps/fjordfall/src/play/session/set-companion.ts';
import { SimulationState } from '../../../../../apps/fjordfall/src/play/session/simulation-state.ts';
import { idleInput } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { verticalFovDegrees } from '../../../../../apps/fjordfall/src/play/visibility.ts';
import { editTerrain } from '../../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('lake'), sketch: createTrout() };
const fish = createObject(world, 'fish', { x: 0, z: 7.6 });
const lake = editTerrain(createTerrain('Grasslands', 256, 1), { x: 0, y: 0, z: 4 }, { mode: 'Lake', radius: 4, material: 'Water' });

function cross(session: SimulationState) {
    for (let step = 0; step < 90; step++) {
        advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, move: 1 } });
    }
    return explorerActivity(session);
}

it('reacts to a held drawing and a real bounce, not just a nearby object', () => {
    const session = new SimulationState({ ...world, objects: [setAbility(fish, 'Pick up', true)] });
    expect(explorerActivity(session)).toBeUndefined();
    advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, interact: true } });
    expect(explorerActivity(session)).toEqual({ carrying: true, airborne: false, swimming: false, diving: false, riding: false, look: 0 });
    const player = session.players.get('solo')!;
    player.cancelCarry();
    performAbility(session, { player, target: session.objects[0], kind: 'Bounce' });
    advanceSolo(session, { elapsedSeconds: 1 / 60, input: idleInput });
    expect(explorerActivity(session)).toMatchObject({ airborne: true, carrying: false });
    player.spectating = true;
    expect(explorerActivity(session)).toBeUndefined();
});

it('rides an exposed deck but hides the explorer in a closed vehicle', () => {
    for (const rideable of [true, false]) {
        const ride = rideable
            ? { ...fish, abilities: { ...defaults, enabled: ['Move'] as const, rideable, route: [{ x: 0, z: 6 }] } }
            : setAbility(fish, 'Drive', true);
        const session = new SimulationState({ ...world, objects: [ride] });
        advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, interact: true } });
        expect(session.players.get('solo')?.driver).toBe(session.objects[0]);
        expect(explorerActivity(session)?.riding).toBe(rideable ? true : undefined);
    }
});

it('recognises lake water, walkable ice and submerged divers', () => {
    const winter = { ...lake, season: 'Winter' as const };
    const frozen = { ...winter, iceWalking: true };
    const game = { ...instantiate(world, 'Race').game!, spawn: { x: 0, z: 10 }, objectives: [], diving: true };
    expect(cross(new SimulationState({ ...world, terrain: winter }))).toMatchObject({ swimming: true, diving: false });
    expect(cross(new SimulationState({ ...world, terrain: frozen }))?.swimming).toBe(false);
    const dive = new SimulationState({ ...world, terrain: frozen, game });
    advanceSolo(dive, { elapsedSeconds: 1 / 60, input: idleInput });
    expect(explorerActivity(dive)?.diving).toBe(false);
    expect(cross(dive)).toMatchObject({ swimming: true, diving: true });
});

it('keeps walking on a rainbow bridge over water', () => {
    const wand = { ...fish, x: 5, worldEffect: 'Rainbow bridge' as const };
    const session = new SimulationState({ ...world, objects: [wand], terrain: lake });
    advanceSolo(session, { elapsedSeconds: 1 / 60, input: idleInput });
    const player = session.players.get('solo')!;
    const span = session.crossing.control(player, session.space(player), session.objects[0])!;
    expect(span.issue).toBe('');
    session.crossing.change(span);
    expect(cross(session)?.swimming).toBe(false);
    expect(player.pedestrian.z).toBeCloseTo(4);
});

it('turns towards a nearby visible companion and relaxes when it disappears', () => {
    const home = { ...fish, x: 2, z: 6 };
    const session = new SimulationState({ ...world, objects: [home] });
    advanceSolo(session, { elapsedSeconds: 1 / 60, input: idleInput });
    setCompanion(session, { home, travelling: false, here: true });
    expect(explorerActivity(session)?.look).toBeCloseTo(-Math.atan2(2, 4));
    session.players.get('solo')!.yaw = Math.PI * 2;
    expect(explorerActivity(session)?.look).toBeCloseTo(-Math.atan2(2, 4));
    const companion = session.companion!;
    companion.waiting = true;
    expect(explorerActivity(session)?.look).toBe(0);
    companion.waiting = false;
    companion.body.box = { ...companion.body.box, x: -3, z: 7 };
    expect(explorerActivity(session)?.look).toBe(.65);
    companion.body.box = { ...companion.body.box, z: -12 };
    expect(explorerActivity(session)?.look).toBe(0);
    companion.body.box = { ...companion.body.box, z: 13 };
    expect(explorerActivity(session)?.look).toBe(0);
});

it('looks away when a solid creation blocks the companion', () => {
    const home = { ...fish, x: 2, z: 6 };
    const wall = { ...fish, id: 'wall', x: 1, z: 8, sketch: { ...fish.sketch, grid: fish.sketch.grid.map(() => 5) } };
    const session = new SimulationState({ ...world, objects: [home, wall] });
    advanceSolo(session, { elapsedSeconds: 1 / 60, input: idleInput });
    setCompanion(session, { home, travelling: false, here: true });
    expect(explorerActivity(session)?.look).toBe(0);
    session.byId.get('wall')!.broken = true;
    expect(explorerActivity(session)?.look).toBeLessThan(0);
});

it('keeps the trailing boots above phone controls while swimming and still accepts look input', () => {
    const session = new SimulationState({ ...world, terrain: lake });
    expect(cross(session)?.swimming).toBe(true);
    const player = session.players.get('solo')!;
    const frame = advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, camera: true, aspect: 390 / 844 } });
    const { camera } = frame;
    // The back boot trails a metre behind the hips and reaches .85 m below water during a kick.
    const down = Math.atan2(camera.y - player.floor + .85, camera.z - player.pedestrian.z - 1);
    const projected = 422 * (1 + Math.tan(down + camera.pitch) / Math.tan(verticalFovDegrees * Math.PI / 360));
    expect(projected).toBeLessThan(780);
    const turn = advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, lookY: .08 } });
    expect(turn.camera.pitch).toBeCloseTo(camera.pitch - .08);
    const downwards = advanceSolo(session, { elapsedSeconds: 1 / 60, input: { ...idleInput, lookY: 2 } });
    expect(downwards.camera.pitch).toBeGreaterThanOrEqual(-Math.PI / 2);
});
