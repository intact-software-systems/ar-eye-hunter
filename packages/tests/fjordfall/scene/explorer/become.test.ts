import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { DrawingAvatar } from '../../../../../apps/fjordfall/src/scene/explorer/drawing-avatar.ts';
import { ExplorerModel } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';
import { PlayerAvatars } from '../../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { boot, world } from '../travel/travel-fixture.ts';

it('becomes a saved drawing for this walk without moving the player or rewriting the source', () => {
    const original = structuredClone(boot);
    const play = new SoloPlay(world);
    const atlas = new THREE.Texture();
    const dispose = vi.spyOn(atlas, 'dispose');
    const material = new THREE.MeshLambertMaterial({ map: atlas });
    const create = vi.fn(() => new DrawingAvatar(boot, material));
    const avatars = new PlayerAvatars(disposeTree, create);
    function walk(move = 0) {
        const frame = play.advance(1 / 60, { ...idleInput, move });
        const { form, activity } = sceneOptions({ play, sandbox: play, filming: undefined });
        avatars.show(frame.players, { seconds: frame.tick / 60, reduced: false, activity, form });
        return avatars.children[0];
    }
    expect(walk()).toBeUndefined();
    const before = play.walkingView()!;
    expect(play.become(boot)).toBe(true);
    const drawing = walk();
    expect(drawing).toBeInstanceOf(DrawingAvatar);
    expect(walk(1)).toBe(drawing);
    expect(create).toHaveBeenCalledTimes(1);
    expect(drawing.position.z).toBeLessThan(before.z);
    const after = play.walkingView()!;
    expect(play.become(undefined)).toBe(true);
    expect(walk()).toBeInstanceOf(ExplorerModel);
    expect(play.walkingView()).toEqual(after);
    expect(dispose).not.toHaveBeenCalled();
    expect(drawing.parent).toBeNull();
    expect(boot).toEqual(original);
});
it('refuses empty drawings and does not replace a driver', () => {
    const play = new SoloPlay({ ...world, objects: [boot] });
    play.startAtCreation(boot.id);
    play.advance(1 / 60, idleInput);
    expect(play.become(boot)).toBe(false);
    const walker = new SoloPlay(world);
    walker.advance(1 / 60, idleInput);
    expect(walker.become({ ...boot, sketch: { ...boot.sketch, grid: boot.sketch.grid.map(() => 0) } })).toBe(false);
    expect(walker.walkingView()?.thirdPerson).toBe(false);
});
