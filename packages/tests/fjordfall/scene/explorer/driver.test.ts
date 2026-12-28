import * as THREE from 'three';
import { expect, it } from 'vitest';

import { setAbility } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { defaultExplorer } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { wholeCreation } from '../../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { transportClip } from '../../../../../apps/fjordfall/src/parts/transport/transport-clip.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { ExplorerModel } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';
import { PlayerAvatars } from '../../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';
import { boot, world } from '../travel/travel-fixture.ts';

it.each(['roof', 'hoist'])('hides the pilot during a %s load and restores it on delivery', (load) => {
    const bay = createWorld('bay');
    const sketch = { ...bay.sketch, depth: 6, grid: bay.sketch.grid.map((_, i) => Number(i % 64 < 12 && i < 768)) };
    const base = createObject({ ...bay, sketch }, 'truck', { x: 0, z: 8 });
    const hook = { ...wholeCreation(base), id: 'hook', clip: transportClip({ kind: 'Gripper', axis: 'x', distance: 30, rise: 20 }) };
    const truck = setAbility(load === 'hoist' ? { ...base, parts: [hook] } : base, 'Drive', true);
    const parcel = { ...base, id: 'parcel', name: 'Parcel', z: 5, cargo: 'Lift' as const };
    const scene = { ...bay, objects: [truck, parcel] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    const interact = { ...idleInput, interact: true };
    play.advance(1 / 60, interact);
    for (let tick = 0; tick < 95; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    expect(play.pilot).toBe('Drive');
    play.advance(1 / 60, interact);
    const loaded = play.advance(1 / 60, idleInput);
    expect(loaded.prompt).toBe(load === 'hoist' ? 'Deliver Parcel' : 'Unload Parcel');
    expect(play.pilot).toBeUndefined();
    expect(play.advance(1 / 60, interact).occupied).toBe('truck');
    expect(play.pilot).toBe('Drive');
});

it.each(['Classic', 'Small', 'Tall'] as const)('sits on the drawing and leans into flight with a %s body', (body) => {
    const model = new ExplorerModel({ ...defaultExplorer, body });
    const eyes = model.getObjectByName('Eyes')!;
    model.pose(0, { walking: false, reduced: true, pilot: 'Drive' });
    const driving = eyes.getWorldPosition(new THREE.Vector3());
    expect(driving.y).toBeLessThan(1.35);
    expect(new THREE.Box3().setFromObject(model).min.y).toBeCloseTo(0);
    model.pose(1, { walking: false, reduced: true, pilot: 'Fly' });
    const flying = eyes.getWorldPosition(new THREE.Vector3());
    expect(flying.z).toBeLessThan(driving.z - .09);
    model.pose(4, { walking: false, reduced: true, pilot: 'Fly' });
    expect(eyes.getWorldPosition(new THREE.Vector3())).toEqual(flying);
});

it('uses the same pilot until changing cameras or leaving the drawing', () => {
    const play = new SoloPlay({ ...world, objects: [boot] });
    play.startAtCreation(boot.id);
    const vehicle = new CreationMesh(boot, new THREE.MeshLambertMaterial());
    const avatars = new PlayerAvatars(disposeTree);
    function advance(camera = false) {
        const frame = play.advance(1 / 60, { ...idleInput, camera });
        expect(frame.occupied).toBe(boot.id);
        const { pilot } = sceneOptions({ play, sandbox: play, filming: undefined });
        avatars.show(frame.players, { seconds: frame.tick / 60, reduced: false, pilot, vehicle });
        return avatars.children[0];
    }
    const me = advance();
    expect(me).toBeInstanceOf(ExplorerModel);
    expect(advance()).toBe(me);
    expect(advance(true)).toBeUndefined();
    expect(advance(true)).toBeInstanceOf(ExplorerModel);
    avatars.show([]);
    expect(avatars.children).toHaveLength(0);
    vehicle.dispose();
});
