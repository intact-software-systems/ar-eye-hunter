import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('adventure');
const drawing = createObject(world, 'original', { x: 12, z: -2 });
const stripe = { ...createSketch(), grid: Array.from({ length: 4096 }, (_, index) => index < 64 ? 3 : 0) };
const mast = { ...createSketch(), grid: Array.from({ length: 4096 }, (_, index) => index % 64 === 0 ? 5 : 0) };

it.each(
    [
        { power: 'Drive', sketch: stripe, forward: 0 },
        { power: 'Drive', sketch: mast, forward: 3 },
        { power: 'Fly', sketch: starter(starterPatterns.Plane), forward: 1 }
    ] as const
)('rescues the trout with a fitted $power copy after reopening the project', async ({ power, sketch, forward }) => {
    const source = { ...drawing, sketch, forward, scale: 2, group: 'old', height: 10 };
    const original = structuredClone(source);
    const adventure = createAdventure({ world, source, power, adventure: 'Rescue' });
    expect(adventure.left).toBeFalsy();
    const saved = new File([JSON.stringify(adventure.right)], 'rescue.json');
    const reopened = await readWorldFile(saved);
    expect(reopened.left).toBeFalsy();
    const project = reopened.right!;
    const ride = project.objects.find((item) => item.id === 'ride');
    expect(ride?.sketch).toEqual(sketch);
    expect(ride?.abilities?.enabled).toEqual([power]);
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    expect(frame.occupied).toBe('ride');
    expect(frame.game?.inventory).toEqual([]);
    const route = new Set<string>();
    for (let tick = 0; tick < 600 && !frame.game?.result; tick++) {
        route.add(frame.game!.progress);
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        if (frame.game?.progress.startsWith('Quest 2')) {
            expect(frame.game.inventory).toEqual(['Trout']);
        }
    }
    expect([...route]).toEqual([
        'Quest 0 / 3 · Collect Stranded trout',
        'Quest 1 / 3 · Reach Safe bank',
        'Quest 2 / 3 · Reach Bridge shelter'
    ]);
    expect(frame.occupied).toBe('ride');
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [], progress: '3 / 3' });
    expect(source).toEqual(original);
});

it('asks for visible blocks before starting with an empty drawing', () => {
    expect(createAdventure({ world, source: drawing, adventure: 'Rescue', power: 'Drive' }).left).toMatch(/block/i);
});

it.each(['Boat', 'Fly'] as const)('crosses water using %s and lights the beacon only on delivery', async (power) => {
    const source = { ...drawing, sketch: power === 'Boat' ? starter(starterPatterns.Boat) : stripe };
    const adventure = createAdventure({ world, source, power, adventure: 'The Lost Lighthouse' });
    expect(adventure.left).toBeFalsy();
    const saved = new File([JSON.stringify(adventure.right)], 'lighthouse.json');
    const reopened = await readWorldFile(saved);
    expect(reopened.left).toBeFalsy();
    const project = reopened.right!;
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    let carried = false;
    const crossed = new Set<number>();
    for (let tick = 0; tick < 600 && !frame.game?.result; tick++) {
        expect(frame.poses.find((pose) => pose.id === 'lighthouse')?.lit).toBe(false);
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        const ride = frame.poses.find((pose) => pose.id === 'ride')!;
        const z = Math.floor(ride.z);
        if (terrainCell(project.terrain!, { x: Math.floor(ride.x), y: -1, z }) === 'Water') {
            crossed.add(z);
        }
        carried ||= frame.game?.inventory.includes('Sunstone') ?? false;
    }
    expect(crossed.size).toBeGreaterThan(20);
    expect(carried).toBe(true);
    expect(frame.occupied).toBe('ride');
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [], progress: '3 / 3' });
    expect(frame.poses.find((pose) => pose.id === 'lighthouse')?.lit).toBe(true);
    const replay = new SoloPlay(project);
    replay.startAtCreation('ride');
    const restart = replay.advance(0, idleInput);
    expect(restart.game).toMatchObject({ result: '', inventory: [] });
    expect(restart.poses.find((pose) => pose.id === 'lighthouse')?.lit).toBe(false);
});

it('offers compatible powers instead of starting a ride stranded on the wrong surface', () => {
    const source = { ...drawing, sketch: stripe };
    expect(createAdventure({ world, source, adventure: 'Rescue', power: 'Boat' }).left).toMatch(/Drive or Fly/);
    expect(createAdventure({ world, source, adventure: 'The Lost Lighthouse', power: 'Drive' }).left).toMatch(/Boat or Fly/);
});

it.each(['Boat', 'Fly'] as const)('blocks straight travel on the rocky crossing but allows a $power solution', (power) => {
    const source = { ...drawing, sketch: starter(power === 'Boat' ? starterPatterns.Boat : starterPatterns.Plane) };
    const adventure = createAdventure({ world, source, power, adventure: 'The Lost Lighthouse', rocky: true });
    expect(adventure.left).toBeFalsy();
    const project = adventure.right!;
    const straight = new SoloPlay(project);
    straight.startAtCreation('ride');
    for (let i = 0; i < 600; i++) {
        straight.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(straight.advance(0, idleInput).game).toMatchObject({ result: '', inventory: ['Sunstone'] });

    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    function travel(ticks: number, turn = 0, lift = 0) {
        for (let tick = 0; tick < ticks; tick++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1, turn, lift });
        }
    }
    travel(80);
    expect(frame.game?.inventory).toEqual(['Sunstone']);
    if (power === 'Boat') {
        travel(31, 1);
        travel(31, -1);
        travel(35);
        travel(31, -1);
        travel(31, 1);
    }
    else {
        travel(26, 0, 1);
        travel(48);
        travel(26, 0, -1);
    }
    travel(180);
    expect(frame.occupied).toBe('ride');
    expect(frame.game).toMatchObject({ result: 'solo won', inventory: [] });
});

it.each(['Walk', 'Crawl'] as const)('can $0 a one-block drawing through Rescue without changing its original', (power) => {
    const source = { ...drawing, sketch: { ...stripe, grid: [3, ...Array<number>(4095).fill(0)] } };
    const original = structuredClone(source);
    expect(createAdventure({ world, source, power, adventure: 'The Lost Lighthouse' }).left).toBeTruthy();
    const result = createAdventure({ world, source, power, adventure: 'Rescue' });
    expect(result.left).toBeFalsy();
    const project = result.right!;
    const ride = project.objects.find((item) => item.id === 'ride')!;
    expect(ride.travelDesign?.gait?.kind).toBe(power);
    expect(ride.sketch).toEqual(source.sketch);
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    let frame = play.advance(0, idleInput);
    for (let i = 0; i < 1500 && !frame.game?.result; i++) {
        frame = play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(frame.game?.result).toBe('solo won');
    expect(source).toEqual(original);
});
