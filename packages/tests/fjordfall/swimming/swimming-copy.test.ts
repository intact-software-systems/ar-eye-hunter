import { expect, it } from 'vitest';

import { AREA, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { roundSketch } from '../../../../apps/fjordfall/src/drawing/round-sketch.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { motionPreview } from '../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import { prepareIsland, swimTrial } from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import { createTerrain, type TerrainMaterial } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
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

it('refits the turned swimmer in the same lake when rounding changes its clearance', () => {
    const studio = workshop();
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -3; x <= 3; x++) {
        for (let z = -7; z <= 7; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const lake = { ...base, terrain: { ...createTerrain('Blank world', 256, 7), edits } };
    const sketch = { ...createSketch(), depth: 16, grid: Array.from({ length: AREA }, (_, i) => i < 48 ? 2 : 0) };
    const flat = { ...drawing, sketch };
    const rounded = { ...drawing, sketch: roundSketch(sketch) };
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
