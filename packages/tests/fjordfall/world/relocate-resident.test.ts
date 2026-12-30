import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { proposePower, type MovementPower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { mapSurface } from '../../../../apps/fjordfall/src/play/exploration-map.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { shellBankBounds } from '../../../../apps/fjordfall/src/terrain/shell-bank.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { receiveRoomView } from '../../../../apps/fjordfall/src/world/studio/receive-room-view.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const bay = { ...createWorld('bay'), terrain: starterTerrain('Archipelago') };
const fish = {
    ...createObject(bay, 'fish', { x: 13.5, z: 27.5 }),
    sketch: createTrout(),
    libraryVersion: 'pin',
    solid: false,
    swim: { mode: 'Free swim', radius: 5, personality: 'Lazy', route: [] }
} as const;
const rock = { ...createObject(bay, 'rock', { x: 19, z: 27.5 }), sketch: createTrout() };
const original = { ...bay, objects: [rock, fish] };

async function openResident(world: FjordWorld) {
    const slot: WorldSlot = { world, savedAt: 1 };
    const disk = { slot, full: false };
    const nextId = () => 'initial';
    const library = new WorldLibrary({
        nextId,
        now: () => 2,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => disk.slot,
            getAll: async () => [disk.slot],
            set: async (_, slot) => {
                if (disk.full) {
                    throw new Error('Disk full');
                }
                disk.slot = slot;
            },
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.select('fish');
    return { studio, disk };
}

async function openEditor(world: FjordWorld, power: MovementPower) {
    const { studio, disk } = await openResident(world);
    await studio.editCreation();
    const candidate = proposePower(world, studio.selection!, power);
    if (typeof candidate === 'string') {
        throw new Error(candidate);
    }
    expect(studio.update(candidate)).toBe(true);
    studio.applyChanges();
    return { studio, disk };
}

it.each([.14, .6])('offers a shallow Keep here recovery at depth %s without moving either resident until confirmed', async (homeDepth) => {
    const { studio, disk } = await openResident(original);
    studio.mode('Play');
    const before = studio.snapshot().world.objects[1];
    const shallows = { ...before, x: -2.5, z: 21.5, headingOffset: .3, swim: { ...fish.swim, homeDepth } };
    const offer = studio.homeInPlay(before, shallows);
    expect(offer).toMatchObject({ issue: 'Choose deeper open water.' });
    if (typeof offer === 'string') {
        throw new Error(offer);
    }
    expect(studio.snapshot().notice).toBe('');
    expect(studio.snapshot().world).toEqual(original);
    expect(disk.slot.world).toEqual(original);
    expect(offer.nearby).toMatchObject({ id: fish.id, headingOffset: .3, swim: shallows.swim });
    expect(offer.distance).toBeCloseTo(Math.hypot(offer.nearby.x - shallows.x, offer.nearby.z - shallows.z));
    expect(offer.distance).toBeGreaterThan(0);
    expect(offer.distance).toBeLessThanOrEqual(8);
    expect(studio.homeInPlay(before, offer.nearby)).toBe('');
    expect(studio.snapshot().world.objects).toEqual([rock, offer.nearby]);
    await studio.dispose();
    expect(disk.slot.world.objects).toEqual([rock, offer.nearby]);
});

it('does not suggest moving a single swimmer out of a group', async () => {
    const grouped = { ...original, objects: original.objects.map((item) => ({ ...item, group: rock.id })) };
    const { studio } = await openResident(grouped);
    studio.mode('Play');
    const before = studio.snapshot().world.objects[1];
    const result = studio.homeInPlay(before, { ...before, x: -2.5, z: 21.5 });
    expect(typeof result).toBe('string');
    expect(result).toBeTruthy();
    expect(studio.snapshot().world).toEqual(grouped);
    await studio.dispose();
});

it('declines a distant water home and retains the original', async () => {
    const { studio } = await openResident(original);
    studio.mode('Play');
    const before = studio.snapshot().world.objects[1];
    expect(studio.homeInPlay(before, { ...before, x: 0, z: 1 })).toBe('Choose deeper open water.');
    expect(studio.snapshot().notice).toBe('');
    expect(studio.snapshot().world).toEqual(original);
    await studio.dispose();
});

it('previews flight above the swimmer and keeps the original home until confirmation', async () => {
    const swimmer = { ...fish, x: 11.2, z: -15 };
    const world = { ...createWorld('cove'), objects: [swimmer] };
    const { studio, disk } = await openEditor(world, 'Fly');
    expect(studio.snapshot()).toMatchObject({
        placement: 'move',
        invalid: '',
        pending: { id: fish.id, x: swimmer.x, z: swimmer.z, height: 4 }
    });
    expect(disk.slot.world).toEqual(world);
    studio.placeAt({ x: 12, z: -14 });
    await studio.confirmPlacement();
    expect(disk.slot.world.objects).toMatchObject([{
        id: fish.id,
        libraryVersion: fish.libraryVersion,
        sketch: fish.sketch,
        x: 12,
        z: -14,
        height: 4,
        abilities: { enabled: ['Fly'] }
    }]);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.snapshot()).toMatchObject({
        notice: 'Move undone · Back in Build',
        noticeKind: 'success',
        selected: fish.id
    });
    studio.history(true);
    expect(studio.snapshot().notice).toBe('');
    expect(studio.selection?.height).toBe(4);
    await studio.dispose();
});

it('distinguishes undoing an in-place edit from a move and keeps existing notices when Undo has nothing to do', async () => {
    const { studio } = await openResident(original);
    studio.message('Choose a creation.');
    studio.history(false);
    expect(studio.snapshot().notice).toBe('Choose a creation.');
    await studio.editCreation();
    expect(studio.update({ ...studio.selection!, name: 'Trout' })).toBe(true);
    studio.applyChanges();
    expect(studio.arrival?.name).toBe('Trout');
    studio.history(false);
    expect(studio.snapshot()).toMatchObject({
        world: original,
        notice: 'Edit undone · Back in Build',
        noticeKind: 'success'
    });
    await studio.dispose();
});

it('can cancel the air preview, retry and recover the same swim settings after flight', async () => {
    const swimmer = { ...fish, x: 11, z: -15, speed: 3, swim: { ...fish.swim, homeDepth: .2 } };
    const world = { ...createWorld('cove'), objects: [swimmer] };
    const { studio, disk } = await openEditor(world, 'Fly');
    studio.cancelPlacement();
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', editing: swimmer, world });
    studio.applyChanges();
    await studio.confirmPlacement();
    await studio.editPowers();
    expect(studio.previousSwimmer).toEqual(swimmer);
    studio.previewSwimReturn(studio.selection!, studio.previousSwimmer!);
    expect(studio.snapshot().invalid).toBe('');
    await studio.confirmPlacement();
    expect(disk.slot.world.objects).toMatchObject([{
        id: swimmer.id,
        speed: swimmer.speed,
        x: swimmer.x,
        z: swimmer.z,
        swim: swimmer.swim
    }]);
    await studio.dispose();
});

it.each(['Walk', 'Crawl', 'Drive'] as const)('suggests a bank with room to %s forward after swimming', async (power) => {
    const swimmer = { ...fish, speed: 2, sketch: { ...fish.sketch, depth: 14 } };
    const { studio, disk } = await openEditor({ ...bay, objects: [swimmer] }, power);
    expect(studio.snapshot().invalid).toBe('');
    const start = studio.snapshot().pending!;
    expect(overlaps(computeFootprint(start), shellBankBounds)).toBe(false);
    await studio.confirmPlacement();
    expectForwardRun(disk.slot.world);
    await studio.dispose();
});

it.each([
    { headingOffset: -.6, x: -2.8060725798148938, z: 12.023993155270965 },
    { headingOffset: -.7, x: -2.067346938286927, z: 11.705473438146534 }
])('clears the starting footprint and forward path at $headingOffset radians', async ({ headingOffset, x, z }) => {
    const swimmer = { ...fish, speed: 2, scale: .5, headingOffset, sketch: { ...fish.sketch, depth: 14 } };
    const obstacle = { ...rock, solid: true, scale: .5, x, z };
    const { studio, disk } = await openEditor({ ...bay, objects: [swimmer, obstacle] }, 'Walk');
    expect(studio.snapshot().invalid).toBe('');
    expect(studio.snapshot().pending?.headingOffset).toBe(headingOffset);
    await studio.confirmPlacement();
    expectForwardRun(disk.slot.world);
    await studio.dispose();
});

function expectForwardRun(world: FjordWorld) {
    const play = new SoloPlay(world);
    play.exploreShore();
    play.startAtCreation(fish.id, 390 / 844);
    const forward = { ...idleInput, move: 1 };
    let frame = play.advance(0, forward);
    for (let tick = 0; tick < 120; tick++) {
        frame = play.advance(1 / 60, forward);
        if (tick > 15) {
            expect(frame.speed, 'tick ' + tick).toBeGreaterThan(0);
        }
    }
    expect(frame.occupied).toBe(fish.id);
    expect(frame.poses[0].travel?.metres).toBeGreaterThan(2);
}

it('allows a manually chosen bank facing the water even without a clear forward run', async () => {
    const swimmer = { ...fish, speed: 2, sketch: { ...fish.sketch, depth: 14 } };
    const { studio, disk } = await openEditor({ ...bay, objects: [swimmer] }, 'Walk');
    const edge = { x: 15.5, z: 38 };
    studio.placeAt(edge);
    expect(studio.snapshot().invalid).toBe('');
    await studio.confirmPlacement();
    expect(disk.slot.world.objects[0]).toMatchObject(edge);
    await studio.dispose();
});

it('moves Return home and a stored route with a Float resident on confirmation', async () => {
    const world = createWorld('cove');
    const item = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
    const boat = setAbility(setAbility(item, 'Light up', true), 'Float', true);
    const resident = {
        ...boat,
        behavior: { ...defaultBehavior(item), kind: 'Return home' as const },
        abilities: { ...boat.abilities!, route: [{ x: 4, z: item.z }] }
    };
    const { studio, disk } = await openResident({ ...world, objects: [resident] });
    studio.beginPlacement('move', { surface: 'Water', gridSnap: false });
    expect(studio.snapshot().pending?.z).toBeLessThan(-6);
    expect(disk.slot.world.objects).toEqual([resident]);
    await studio.confirmPlacement();
    const [moved] = disk.slot.world.objects;
    expect(moved.z).toBeLessThan(-6);
    expect.soft(moved.behavior?.home).toEqual({ x: moved.x, z: moved.z });
    expect(moved.abilities?.route).toEqual([{ x: moved.x + 4, z: moved.z }]);
    await studio.dispose();
});

it('offers a bank before replacing swimming, cancels back to the draft and restores swimming on Undo', async () => {
    const { studio } = await openEditor(original, 'Walk');
    expect(studio.snapshot()).toMatchObject({ placement: 'move', pending: { id: fish.id }, invalid: '', world: original });
    studio.placeAt({ x: fish.x, z: fish.z });
    expect(studio.snapshot().invalid).toMatch(/land/i);
    await studio.confirmPlacement();
    expect(studio.snapshot().world).toEqual(original);
    studio.cancelPlacement();
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', editing: fish, world: original });
    studio.history(false);
    expect(studio.selection).toEqual(fish);
    await studio.dispose();
});

it('keeps the old home until a retry succeeds, then undoes movement and location together', async () => {
    const { studio, disk } = await openEditor(original, 'Walk');
    disk.full = true;
    await studio.confirmPlacement();
    expect(studio.snapshot()).toMatchObject({ pending: { id: fish.id }, world: original });
    expect(disk.slot.world).toEqual(original);
    expect(studio.snapshot().notice).toMatch(/try Move here again/i);
    disk.full = false;
    await Promise.all([studio.confirmPlacement(), studio.confirmPlacement()]);
    const [neighbour, walker] = disk.slot.world.objects;
    expect(neighbour).toEqual(rock);
    expect(walker).toMatchObject({ id: fish.id, libraryVersion: 'pin', sketch: fish.sketch, travelDesign: { gait: { kind: 'Walk' } } });
    expect(walker.swim).toBeUndefined();
    expect(studio.snapshot().world.objects).toEqual([rock, walker]);
    studio.history(false);
    expect(studio.snapshot().world).toEqual(original);
    await studio.dispose();
});

it('rejects a changed save while choosing the bank', async () => {
    const { studio, disk } = await openEditor(original, 'Walk');
    const newer = { world: { ...original, name: 'Other tab' }, savedAt: 42 };
    disk.slot = newer;
    await studio.confirmPlacement();
    expect(disk.slot).toEqual(newer);
    expect(studio.snapshot().notice).toMatch(/another tab/i);
    expect(studio.snapshot().world).toEqual(original);
    await studio.dispose();
});

it.each(['Swim', 'Float'] as const)('suggests water for %s without changing a compatible link or replacing the resident', async (power) => {
    const { studio, disk } = await openEditor(original, 'Crawl');
    await studio.confirmPlacement();
    await studio.dispose();
    const [neighbour, crawler] = disk.slot.world.objects;
    const { studio: editor } = await openEditor(disk.slot.world, power);
    expect(editor.snapshot().invalid).toBe('');
    expect(editor.snapshot().pending?.id).toBe(crawler.id);
    expect(editor.snapshot().world.objects).toEqual([neighbour, crawler]);
    await editor.confirmPlacement();
    const objects = editor.snapshot().world.objects;
    expect(objects).toHaveLength(2);
    expect(objects[0]).toEqual(neighbour);
    expect(objects[1]).toMatchObject({ id: crawler.id, libraryVersion: 'pin', sketch: crawler.sketch });
    expect([objects[1].x, objects[1].z]).not.toEqual([crawler.x, crawler.z]);
    await editor.dispose();
});

it('keeps a moving resident out of room admission until its home is saved', async () => {
    const { studio } = await openEditor(original, 'Walk');
    const moving = studio.confirmPlacement();
    const status = studio.snapshot().status;
    await studio.join(async () => {
        throw new Error('Room admission must wait for the resident');
    });
    const notice = studio.snapshot().notice;
    await moving;
    expect(status).toBe('Saving');
    expect(notice).toBe('');
    expect(studio.snapshot().status).toBe('Saved');
    await studio.dispose();
});

it('leaves shared Float previews independent of local home suggestions after a peer edit', () => {
    const world = { ...bay, objects: [{ ...rock, height: 4 }] };
    const pending = setAbility(world.objects[0], 'Float', true);
    const preview = receiveRoomView({
        ...openStudioView(world),
        selected: rock.id,
        editing: world.objects[0],
        placement: 'move',
        pending
    }, { world: { ...world, name: 'Renamed' } });
    expect(preview.pending).toEqual(pending);
    expect(preview.invalid).toBe('');
});

it.each(['Walk', 'Swim', 'Float'] as const)('keeps a group together if %s would require a new home', async (power) => {
    const world = power === 'Walk' ? original : {
        ...createWorld('dry'),
        objects: [{ ...rock, x: 9, z: -1 }, { ...rock, id: fish.id, x: -9, z: -1 }]
    };
    const grouped = { ...world, objects: world.objects.map((item) => ({ ...item, group: rock.id })) };
    const { studio, disk } = await openEditor(grouped, power);
    const destination = power === 'Walk' ? 'land' : 'water';
    expect(studio.snapshot().notice).toBe('Ungroup before moving this creation to ' + destination + '.');
    expect(studio.snapshot()).toMatchObject({ mode: 'Create', editing: { id: fish.id }, world: grouped });
    expect(studio.snapshot().pending).toBeUndefined();
    expect(disk.slot.world).toEqual(grouped);
    await studio.dispose();
});

it('allows compatible Powers on one group member without detaching it', async () => {
    const grouped = { ...original, objects: original.objects.map((item) => ({ ...item, group: rock.id })) };
    const { studio, disk } = await openEditor(grouped, 'Float');
    await studio.dispose();
    expect(disk.slot.world.objects[0]).toEqual(grouped.objects[0]);
    expect(disk.slot.world.objects[1]).toMatchObject({
        id: fish.id,
        group: rock.id,
        abilities: { enabled: ['Float'] },
        x: fish.x,
        z: fish.z
    });
});

it('previews the exact previous swim without rolling back new details, even after cancelling and retrying', async () => {
    const swimmer = {
        ...fish,
        speed: 3,
        swim: {
            ...fish.swim,
            mode: 'Follow path' as const,
            homeDepth: .2,
            schedule: { activeSeconds: 30, restSeconds: 4 },
            route: [{ x: 14, z: 27.5, depth: .2 }]
        }
    };
    const { studio, disk } = await openEditor({ ...bay, objects: [rock, swimmer] }, 'Walk');
    await studio.confirmPlacement();
    const walker = disk.slot.world.objects[1];
    await studio.editPowers();
    const previous = studio.previousSwimmer!;
    expect(previous).toEqual(swimmer);
    const source = studio.selection!;
    expect(studio.update({ ...source, name: 'Climber' })).toBe(true);
    studio.previewSwimReturn(source, previous);
    expect(studio.snapshot().pending).toBeUndefined();
    studio.previewSwimReturn(studio.selection!, studio.previousSwimmer!);
    const pending = studio.snapshot().pending;
    expect(pending).toMatchObject({
        id: swimmer.id,
        libraryVersion: swimmer.libraryVersion,
        x: swimmer.x,
        z: swimmer.z,
        swim: swimmer.swim,
        speed: swimmer.speed,
        name: 'Climber',
        travelDesign: walker.travelDesign
    });
    studio.cancelPlacement();
    expect(disk.slot.world.objects).toEqual([rock, walker]);
    studio.cancelEdit();
    await studio.editPowers();
    studio.previewSwimReturn(studio.selection!, studio.previousSwimmer!);
    disk.full = true;
    await studio.confirmPlacement();
    expect(disk.slot.world.objects).toEqual([rock, walker]);
    disk.full = false;
    await studio.confirmPlacement();
    expect(disk.slot.world.objects).toMatchObject([rock, {
        id: swimmer.id,
        swim: swimmer.swim,
        x: swimmer.x,
        z: swimmer.z,
        travelDesign: walker.travelDesign
    }]);
    studio.history(false);
    expect(studio.snapshot().world.objects).toEqual([rock, walker]);
    await studio.dispose();
});

it('does not return another resident or rewind an intervening edit', async () => {
    const { studio, disk } = await openEditor(original, 'Walk');
    await studio.confirmPlacement();
    const walker = disk.slot.world.objects[1];
    studio.select(rock.id);
    await studio.editPowers();
    expect(studio.previousSwimmer).toBeUndefined();
    studio.cancelEdit();
    expect(studio.update({ ...rock, name: 'Peak' })).toBe(true);
    await studio.files.save();
    expect(studio.snapshot().status).toBe('Saved');
    studio.select(fish.id);
    await studio.editPowers();
    expect(studio.previousSwimmer).toBeUndefined();
    studio.previewSwimReturn(studio.selection!, fish);
    expect(studio.snapshot().pending).toBeUndefined();
    await studio.dispose();
    expect(disk.slot.world.objects).toEqual([{ ...rock, name: 'Peak' }, walker]);
});

it('suggests a walking start without a canopy between the camera and the trout', async () => {
    const { studio } = await openEditor({ ...bay, objects: [fish] }, 'Walk');
    const start = studio.snapshot().pending!;
    for (let step = 1; step <= 6; step++) {
        expect(mapSurface(bay, { x: start.x, z: start.z + step })).not.toBe('Leaves');
    }
    await studio.dispose();
});
