import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { applyRecipe, createRecipe } from '../../../../apps/fjordfall/src/abilities/recipes/motion-recipe.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createVillageDrawing, extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { resolveGuestActivity } from '../../../../apps/fjordfall/src/play/village/resident-guest.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('village'), terrain: createTerrain('Fjordfall', 256, 7) };
const seat = { ...createVillageDrawing(world, 'Seat'), name: 'Bench', x: 4 };
const door = { ...createVillageDrawing(world, 'Door'), z: 7.6 };
const interact = { ...idleInput, interact: true };

it('invites one guest to a specific renamed seat for this session only', () => {
    const village = { ...world, objects: [seat, { ...seat, x: -4, id: 'other' }] };
    const play = new SoloPlay(village);
    const before = play.advance(0, idleInput);
    expect(before.guest).toBeUndefined();
    play.invitation.invite('other');
    const visit = play.advance(0, idleInput);
    expect(visit.guest).toMatchObject({ kind: 'sit', id: 'other' });
    expect(visit.poses).toEqual(before.poses);
    expect(visit.players).toEqual(before.players);
    expect(new SoloPlay(village).advance(0, idleInput).guest).toBeUndefined();
    play.invitation.invite(undefined);
    expect(play.advance(0, idleInput).guest).toBeUndefined();
});

it('waits for a working door to open and stops passage when it closes', () => {
    const close = { id: 'close', trigger: 'Timer', seconds: 1, actions: [{ kind: 'Close', target: door.id }] } as const;
    const play = new SoloPlay({ ...world, objects: [{ ...door, rules: [close] }] });
    play.invitation.invite(door.id);
    expect(play.advance(.04, idleInput).guest).toBeUndefined();
    const open = play.advance(.04, interact);
    expect(open.guest).toMatchObject({ kind: 'pass', id: door.id, deck: 0 });
    expect(play.advance(.04, idleInput).guest?.start).toBe(open.guest?.start);
    for (let frame = 0; frame < 24; frame++) {
        play.advance(.04, idleInput);
    }
    expect(play.advance(0, idleInput).guest).toBeUndefined();
});

it('boards only the chosen vehicle with its driver and disembarks on exit', () => {
    const car = setAbility(createObject({ ...world, sketch: createTrout() }, 'car', { x: 0, z: 7.6 }), 'Drive', true);
    const play = new SoloPlay({ ...world, objects: [car, { ...car, id: 'other', x: 5 }] });
    play.invitation.invite('other');
    expect(play.advance(.04, idleInput).guest).toBeUndefined();
    const alone = play.advance(.04, interact);
    expect(alone.occupied).toBe(car.id);
    expect(alone.guest).toBeUndefined();
    play.invitation.invite(car.id);
    expect(play.advance(.04, { ...idleInput, move: 1 }).guest).toMatchObject({ kind: 'ride', id: car.id });
    expect(play.advance(.04, interact).guest).toBeUndefined();
});

it('reserves room beside a standing rider but allows a tiny driven vehicle', () => {
    const sketch = extrude(['BBBBBB', 'BBBBBB'], 6);
    const item = createObject({ ...world, sketch }, 'deck', { x: 0, z: 7.6 });
    const platform = applyRecipe({
        world,
        item,
        recipe: createRecipe('Moving platform'),
        trackId: 'path',
        destination: ''
    });
    if (typeof platform === 'string') {
        throw new Error(platform);
    }
    expect(resolveGuestActivity(setAbility(item, 'Drive', true))).toBe('ride');
    const wide = { ...platform, sketch: extrude(['BBBBBBBBBB'], 6), scale: 2 };
    expect(resolveGuestActivity(wide)).toBe('ride');
    expect.soft(resolveGuestActivity({ ...wide, sketch: extrude(['B   BB   B'], 6) })).toBeUndefined();
    expect.soft(resolveGuestActivity(platform)).toBeUndefined();

    const play = new SoloPlay({ ...world, objects: [platform] });
    play.invitation.invite(platform.id);
    const riding = play.advance(.04, interact);
    expect(riding.occupied).toBe(platform.id);
    expect(riding.guest).toBeUndefined();
});

it('keeps the player aboard without offering a passenger spot on hidden platform sides', () => {
    const sketch = extrude(['B'.repeat(20), 'B'.repeat(20)], 6);
    const item = createObject({ ...world, sketch }, 'deck', { x: 0, z: 7.6 });
    const platform = applyRecipe({
        world,
        item,
        recipe: createRecipe('Moving platform'),
        trackId: 'path',
        destination: ''
    });
    if (typeof platform === 'string') {
        throw new Error(platform);
    }
    const { cells, minX } = computeVolume(sketch);
    const blocks = Array.from(cells.keys()).filter((index) => {
        const column = index % GRID_SIZE - minX;
        return cells[index] && (column < 7 || column >= 13);
    });
    const sides = {
        id: 'sides',
        name: 'Sides',
        blocks,
        locked: false,
        hidden: true,
        pivot: blocks[0],
        axis: 'x',
        travel: 1,
        light: '#ffbf52',
        ability: 'Manual'
    } as const;
    const deck = { ...platform, parts: [sides] };
    expect(resolveGuestActivity({ ...platform, parts: [{ ...sides, hidden: false }] })).toBe('ride');
    expect.soft(resolveGuestActivity(deck)).toBeUndefined();

    const play = new SoloPlay({ ...world, objects: [deck] });
    play.invitation.invite(deck.id);
    const riding = play.advance(.04, interact);
    expect(riding.occupied).toBe(deck.id);
    expect(riding.guest).toBeUndefined();
});

it('leaves Blank world empty and ignores invitations to ordinary objects', () => {
    const blank = new SoloPlay({ ...world, terrain: createTerrain('Blank world', 256, 7), objects: [seat] });
    blank.invitation.invite(seat.id);
    expect(blank.advance(0, idleInput).guest).toBeUndefined();

    const wall = { ...createVillageDrawing(world, 'Wall'), name: 'Door' };
    const play = new SoloPlay({ ...world, objects: [wall] });
    play.invitation.invite(wall.id);
    expect(play.advance(0, idleInput).guest).toBeUndefined();
    expect(play.invitation.invitedTo).toBeUndefined();
});
