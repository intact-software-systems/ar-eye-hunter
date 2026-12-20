import { expect, it } from 'vitest';

import { AREA, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { roundSketch } from '../../../../apps/fjordfall/src/drawing/forms/round-sketch.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { motionPreview } from '../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import { prepareIsland, swimTrial } from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import { proposeMoves } from '../../../../apps/fjordfall/src/swimming/quick-moves/propose-moves.ts';
import { createTerrain, type TerrainMaterial } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

function workshop() {
    let id = 0;
    const nextId = () => String(++id);
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => {
            throw Error('Preview must be private');
        }
    });
    return new Studio({ library, nextId });
}

const base = createWorld('bay');
const drawing = createObject(base, 'drawing', { x: 0, z: 0 });
const grid = Array.from({ length: AREA }, (_, i) => {
    const x = i % 64;
    const row = Math.floor(i / 64);
    if (x === 26 && row === 25) {
        return 3;
    }
    return x >= 15 && x <= 49 && row >= 16 && row <= 45 && (x <= 32 || row >= 36) ? 2 : 0;
});
const painted = { ...drawing, sketch: { ...createSketch(), grid } };
const boot = { ...painted, parts: [{ ...motionPreview(painted, 'Bob').motion, id: 'bounce' }] };
const canvas = { ...drawing, sketch: { ...createSketch(), grid: Array<number>(AREA).fill(2) } };

it('quick swim uses the open water in this fjord without resizing the drawing', () => {
    const studio = workshop();
    const { offers, origin } = proposeMoves({ studio, source: boot });
    const launch = offers.find((offer) => offer.move === 'Swim')!;
    expect(launch.destination).toBe(origin);
    expect(launch.item.scale).toBe(boot.scale);
    expect(launch.item.swim).toBeDefined();
    expect(launch.item.z).toBeLessThan(-6);
    expect(origin.objects).toHaveLength(0);
});

it('keeps the view from the landing spot to a moving boot clear of the lagoon cabin', () => {
    const { offers } = proposeMoves({ studio: workshop(), source: boot });
    const { world, item } = offers.find((offer) => offer.move === 'Step ashore')!;
    for (const aspect of [1366 / 768, 390 / 844]) {
        const play = new SoloPlay(world);
        play.startAtCreation(item.id, aspect);
        const { camera } = play.advance(0, { ...idleInput, aspect });
        const distance = Math.hypot(camera.x - item.x, camera.z - item.z);
        for (let d = 0; d < distance; d += .25) {
            const x = Math.floor(camera.x - d * Math.sin(camera.yaw));
            const z = Math.floor(camera.z - d * Math.cos(camera.yaw));
            const y = Math.floor(camera.y + d * Math.tan(camera.pitch));
            expect(terrainCell(world.terrain!, { x, y, z })).toBe('Air');
        }
    }
});

it('fits the largest viable copy for the actual shore and swims without changing the drawing', () => {
    const studio = workshop();
    const original = structuredClone(boot);
    const prepared = prepareIsland({ studio, item: boot }, 'Archipelago');
    expect(prepared.error).toBeUndefined();
    const trial = swimTrial({
        prepared,
        recipe: { kind: 'Swim', speed: 2, personality: 'Curious', nearby: false, radius: 6 },
        route: [],
        history: []
    })!;
    expect(trial.issue).toBeUndefined();
    expect(trial.fish).toMatchObject({ scale: .75, sketch: original.sketch });
    expect(trial.fish.parts?.map((part) => part.clip)).toEqual([original.parts[0].clip]);
    const play = new SoloPlay(trial.world);
    const first = play.advance(0, idleInput).poses[0];
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const last = play.advance(0, idleInput).poses[0];
    expect(Math.hypot(last.x - first.x, last.z - first.z)).toBeGreaterThan(.1);
    expect(boot).toEqual(original);

    const pond = { ...base, terrain: swimStarter('Sky Islands') };
    const full = prepareIsland({ studio, item: boot }, pond);
    expect(full.fish).toBeDefined();
    expect(full.fish?.scale ?? 1).toBe(1);
    const small = { ...boot, scale: .6 };
    expect(prepareIsland({ studio, item: small }, 'Archipelago').fish?.scale).toBe(.6);
});

it('uses the starter pond only for a private full-canvas trial, never to replace a blocked destination', () => {
    const studio = workshop();
    const prepared = prepareIsland({ studio, item: canvas }, 'Preview');
    expect(prepared.island?.terrain?.landscape).toBe('Sky Islands');
    expect(prepared.fish?.scale).toBe(.5);
    const saved = { ...base, terrain: swimStarter('Archipelago') };
    const original = structuredClone(saved);
    expect(prepareIsland({ studio, item: canvas }, saved).fish).toBeUndefined();
    expect(saved).toEqual(original);
});

function shallowLake(radius: number) {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -radius; x <= radius; x++) {
        for (let z = -7; z <= 7; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const lake = { ...base, terrain: { ...createTerrain('Blank world', 256, 7), edits } };
    const sketch = { ...createSketch(), depth: 16, grid: Array.from({ length: AREA }, (_, i) => i < 48 ? 2 : 0) };
    const flat = { ...drawing, sketch };
    const rounded = { ...drawing, sketch: roundSketch(sketch) };
    return { lake, flat, rounded };
}

it('refits the turned swimmer in the same lake when rounding changes its clearance', () => {
    const studio = workshop();
    const { lake, flat, rounded } = shallowLake(3);
    const route = [{ x: .5, z: -2.5, depth: .12 }];
    for (const [before, item, expected] of [[flat, rounded, 1], [rounded, flat, .75]] as const) {
        const fit = prepareIsland({ studio, item: before }, lake).fit!;
        const position = { ...fit.sites[0].water, turns: 1, site: 0, fit };
        const trial = swimTrial({
            prepared: prepareIsland({ studio, item, selected: fit }, lake),
            history: [position],
            recipe: { kind: 'Swim', speed: 2, personality: 'Curious', nearby: false, radius: 6 },
            route
        })!;
        expect.soft(trial.fish.scale ?? 1).toBe(expected);
        expect.soft(trial.history.at(-1)).toMatchObject({ x: .5, z: -1.5, turns: 1, site: 0, fit: { scale: expected } });
        expect.soft(trial.fish.swim.route).toEqual(route);
        expect.soft(trial.issue).toBeUndefined();
    }
});

it('checks a restored custom spot against nearby creations and leaves the next spot available', () => {
    const studio = workshop();
    const { lake, flat, rounded } = shallowLake(9);
    const sketch = { ...createSketch(), depth: 1, grid: Array.from({ length: AREA }, (_, i) => i === 0 ? 2 : 0) };
    const rock = { ...createObject(lake, 'rock', { x: -2, z: -1.5 }), sketch };
    const world = { ...lake, objects: [rock] };
    const fit = prepareIsland({ studio, item: rounded }, world).fit!;
    const position = { ...fit.sites[0].water, turns: 1, site: 0, fit };
    const prepared = prepareIsland({ studio, item: flat, selected: fit }, world);
    const recipe = { kind: 'Swim', speed: 2, personality: 'Curious', nearby: false, radius: 6 } as const;
    const trial = swimTrial({ prepared, history: [position], recipe, route: [] })!;
    const current = trial.history.at(-1)!;
    expect(current).toMatchObject({ x: -5.5, z: -1.5, site: -1 });
    expect(trial.issue).toBe('Leave more space between creations.');
    const next = { ...current, ...current.fit.sites[0].water, site: 0 };
    expect(next).toMatchObject({ x: 2.5, z: -1.5 });
    expect(swimTrial({ prepared, history: [current, next], recipe, route: [] })?.issue).toBeUndefined();
});

it('names the incoming swimmer without renaming the original or the first resident of a saved island', () => {
    const studio = workshop();
    const saved = { ...base, terrain: swimStarter('Archipelago'), objects: [{ ...boot, id: 'resident' }] };
    const result = prepareIsland({ studio, item: boot }, saved);
    expect(result.fish?.name).toBe('Creation 2');
    expect(boot.name).toBe('Creation 1');
    expect(saved.objects[0].name).toBe('Creation 1');
});
