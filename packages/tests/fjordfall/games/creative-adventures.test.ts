import { MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, BLOCK_SIZE, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import type { RuleAction } from '../../../../apps/fjordfall/src/rules/rule-actions.ts';
import { song } from '../../../../apps/fjordfall/src/rules/tunes.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

function honkAtGiant(actions: readonly RuleAction[]) {
    const world = { ...createWorld('chime'), sketch: createTrout() };
    const source = createObject(world, 'player', { x: 0, z: 0 });
    const project = createAdventure({ world, source, adventure: 'The Sleeping Giant', power: 'Drive' }).right!;
    const [ride, ...objects] = project.objects;
    const wired: WorldObject = {
        ...ride,
        rules: [{ id: 'new', trigger: 'Honk input', actions }]
    };
    const edited = { ...project, objects: [wired, ...objects] };
    expect(validateWorld(edited)).toEqual([]);
    const play = new SoloPlay(edited);
    play.startAtCreation('ride');
    return { play, giant: objects.find((item) => item.id === 'sleeping-giant')! };
}

it('hears a first-tick chime and opens both eyes even if the rule already lit the giant', () => {
    const { play, giant } = honkAtGiant([
        { kind: 'Light up', target: 'sleeping-giant' },
        { kind: 'Play sound', target: 'sleeping-giant', sound: 'Chime' }
    ]);
    const first = play.advance(1 / 60, { ...idleInput, honk: true });
    expect(first.sounds).toContain('Chime');
    expect(first.game?.result).toBe('solo won');
    expectOpenEyes(giant, play);
});

it('counts opening the eyelids directly and celebrates once', () => {
    const { play, giant } = honkAtGiant([
        { kind: 'Toggle animation', target: 'sleeping-giant', name: 'eyelids' }
    ]);
    const first = play.advance(1 / 60, { ...idleInput, honk: true });
    expect(first.game?.result).toBe('solo won');
    play.advance(.1, idleInput);
    const repeat = play.advance(1 / 60, { ...idleInput, honk: true });
    const pose = repeat.poses.find((item) => item.id === giant.id)!;
    expect(pose.animations).toContainEqual({ id: 'celebrate', start: 1 });
    expectOpenEyes(giant, play);
});

it('keeps my trout and the tune I wrote for it through a win and replay', () => {
    const world = { ...createWorld('play'), sketch: createTrout() };
    const sound = song(['A', 'D', 'C']);
    const source: WorldObject = { ...createObject(world, 'original', { x: -3, z: 4 }), abilities: { ...defaults, enabled: ['Play sound'], sound } };
    const before = structuredClone(source);
    const result = createAdventure({ world, source, adventure: 'The Sleeping Giant', power: 'Drive' });
    expect(result.left).toBeUndefined();
    const project = result.right!;
    expect(project.objects.find((item) => item.id === 'ride')?.sketch).toEqual(source.sketch);
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    for (let i = 0; i < 100; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.advance(0, idleInput).game?.result).toBe('');
    expect(play.advance(0, idleInput).game?.progress).toBe('Honk to sing!');
    const music = play.advance(1 / 60, { ...idleInput, honk: true });
    expect(music.sounds).toContain(sound);
    expect(music.game?.result).toBe('solo won');
    expect(new SoloPlay(project).advance(0, idleInput).game?.result).toBe('');
    expect(source).toEqual(before);
});

function expectOpenEyes(giant: WorldObject, play: SoloPlay) {
    const paint = new MeshLambertMaterial();
    const model = new CreationMesh(giant, paint);
    const lids = model.pieces.find((piece) => piece.part?.id === 'eyelids')!;
    const volume = computeVolume(giant.sketch);
    const open = lids.part!.blocks.map((block) => volume.cells[block - AREA]);
    expect(open).toContain(15);
    expect(open.filter((ink) => ink === 16)).toHaveLength(8);
    for (let tick = 0; tick < 180; tick++) {
        play.advance(1 / 60, idleInput);
    }
    const frame = play.advance(0, idleInput);
    const pose = frame.poses.find((item) => item.id === giant.id)!;
    for (const reduced of [false, true]) {
        model.play({ pose, tick: frame.tick, reduced });
        expect(lids.surface.mesh.position.z).toBeLessThan(lids.pivot.z - BLOCK_SIZE);
    }
    model.dispose();
    paint.dispose();
}

it('answers a song once and holds both eyes open after the celebration, including with reduced motion', () => {
    const world = { ...createWorld('quiet'), sketch: createTrout() };
    const source = createObject(world, 'player', { x: 0, z: 0 });
    const result = createAdventure({ world, source, adventure: 'The Sleeping Giant', power: 'Drive' });
    const project = result.right!;
    const giant = project.objects.find((item) => item.id === 'sleeping-giant')!;
    expect(giant.scale).toBeLessThanOrEqual(1);
    expect(giant.light).not.toBe(source.light);
    const play = new SoloPlay(project);
    play.startAtCreation('ride');
    for (let i = 0; i < 100; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const awake = play.advance(1 / 60, { ...idleInput, honk: true });
    const answer = awake.poses.find((pose) => pose.id === giant.id)?.animations;
    expect(answer).toEqual([{ id: 'celebrate', start: 101 }, { id: 'eyelids', start: 101 }]);
    expect(play.advance(.1, idleInput).poses.find((pose) => pose.id === giant.id)?.animations).toEqual(answer);
    expectOpenEyes(giant, play);
});
