import { expect, it } from 'vitest';

import { AbilityDemo } from '../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { ReturnToPlay } from '../../../../apps/fjordfall/src/controls/return-to-play.ts';
import { computeResidentTrick } from '../../../../apps/fjordfall/src/controls/tricks/compute-resident-trick.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { isVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import type { ResidentName } from '../../../../apps/fjordfall/src/terrain/residents.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { createPlacementDraft } from '../../../../apps/fjordfall/src/world/release-creation.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { Workspaces } from '../../../../apps/fjordfall/src/world/workspaces.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const island = { ...world, terrain: starterTerrain('Archipelago') };
const drawing = createObject(world, 'drawing', { x: 0, z: 0 });
const names = ['Skim', 'Tumble', 'Glim', 'Bramble', 'Kite'] as const;

function borrow(name: Exclude<ResidentName, 'Pip'>, alternate = false) {
    const result = computeResidentTrick({ name, source: drawing, alternate, world: island });
    if (typeof result === 'string') {
        throw Error(result);
    }
    return result;
}

for (const name of names) {
    it('saves both ' + name + ' variations as distinct library drafts without changing the drawing', () => {
        const before = structuredClone(drawing);
        const first = borrow(name);
        const second = borrow(name, true);
        expect(second).not.toEqual(first);
        for (const item of [first, second]) {
            expect(item.sketch).toEqual(before.sketch);
            expect(isVersion({ ...createPlacementDraft(item, world.sketch, 'copy'), id: 'saved' })).toBe(true);
        }
        expect(drawing).toEqual(before);
    });
}

it('keeps existing movement and custom artwork safe', () => {
    const driven = setAbility(drawing, 'Drive', true);
    for (const name of names) {
        expect(typeof computeResidentTrick({ name, source: driven, alternate: false, world: island })).toBe('string');
    }
    const { abilities, ...painted } = borrow('Kite');
    for (const name of ['Kite', 'Bramble'] as const) {
        expect(typeof computeResidentTrick({ name, source: painted, alternate: true, world: island })).toBe('string');
    }
});

it('lights up close to the player and dims at a distance', () => {
    const lamp = borrow('Glim');
    function lit(z: number) {
        const play = new SoloPlay({ ...world, objects: [{ ...lamp, z }] });
        return play.advance(.1, idleInput).poses[0].lit;
    }
    expect(lit(7)).toBe(true);
    expect(lit(-10)).toBe(false);
});

it('moves and hops with an automatic clip', () => {
    const goat = borrow('Tumble');
    const play = new SoloPlay({ ...world, objects: [goat] });
    expect(play.advance(.1, idleInput).poses[0].x).toBeGreaterThan(0);
    const jump = goat.parts![0];
    expect(jump.ability).toBe('Automatic');
    expect(sampleAnimation(jump.clip!, jump.clip!.duration / 4).translation[1]).toBeGreaterThan(0);
});

for (const ability of ['Drive', 'Fly', 'Pick up'] as const) {
    it('demonstrates ' + ability + ' on a wheeled copy', () => {
        const cart = borrow(ability === 'Pick up' ? 'Bramble' : 'Kite');
        expect(cart.travelDesign?.wheels).toBeDefined();
        expect(cart.abilities?.enabled).toContain(ability);
        const demo = new AbilityDemo(world, cart, ability);
        for (let step = 0; step < 40; step++) {
            demo.advance(.1);
        }
        expect(demo.result).toBe(ability);
    });
}

it('previews the glow switching off and back on as a visitor moves', () => {
    for (const alternate of [false, true]) {
        const lamp = borrow('Glim', alternate);
        const demo = new AbilityDemo(world, lamp, { kind: 'React' });
        const glow = Array.from({ length: 35 }, () => demo.advance(.1).poses.find((pose) => pose.id === lamp.id)?.lit);
        expect(glow[0]).toBe(true);
        expect(glow).toContain(false);
        expect(glow.at(-1)).toBe(true);
    }
});

it('copies a swimmer directly into open water and starts swimming', () => {
    const fish = borrow('Skim');
    const draft = createPlacementDraft(fish, world.sketch, 'lagoon');
    let id = 0;
    const copy = copyWorld(draft.world, new Map(), () => String(++id)).right!;
    const build = new Workspaces().beginCollection(openStudioView(island, true), copy.objects);
    expect(build.mode, build.notice).toBe('Build');
    const pending = build.pending!;
    const back = new ReturnToPlay();
    back.remember({ world: island, play: new SoloPlay(island) });
    const swimmer = { ...pending, ...back.buildSpot(island, { pending, resident: { x: 1, z: 1 } }) };
    const scene = { ...island, objects: [swimmer] };
    expect(validateWorld(scene)).toEqual([]);
    expect(swimmer.swimDesign?.fin?.asset).toBe('striped-fin');
    const play = new SoloPlay(scene);
    const pose = play.advance(.1, idleInput).poses[0];
    expect(Math.hypot(pose.x - swimmer.x, pose.z - swimmer.z)).toBeGreaterThan(0);
});

it('keeps both the visitor and lamp in frame through the glow demonstration on a tablet', () => {
    const demo = new AbilityDemo(world, borrow('Glim', true), { kind: 'React' });
    const aspect = 410 / 380;
    for (let step = 0; step < 35; step++) {
        const { camera, players, poses } = demo.advance(.1, aspect);
        const planes = frustum({ ...camera, aspect });
        for (const point of [players[0], { ...players[0], y: players[0].y + 1.8 }, poses.find((pose) => pose.id === drawing.id)!]) {
            const relative = { x: point.x - camera.x, y: point.y - camera.y, z: point.z - camera.z };
            expect(planes.every((plane) => plane(relative) > 0)).toBe(true);
        }
    }
});
