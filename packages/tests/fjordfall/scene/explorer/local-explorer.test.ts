import { expect, it } from 'vitest';

import { explorerLooks } from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { sceneOptions } from '../../../../../apps/fjordfall/src/controls/session/rendering/start-rendering.ts';
import { instantiate } from '../../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { disposeTree } from '../../../../../apps/fjordfall/src/scene/dispose-tree.ts';
import { ExplorerModel } from '../../../../../apps/fjordfall/src/scene/explorer/explorer-model.ts';
import { PlayerAvatars, visiblePlayers } from '../../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

for (const template of ['Sandbox', 'Rescue', 'Treasure'] as const) {
    it('shows my explorer in ' + template + ' and keeps weather tracks in the sandbox', () => {
        const world = instantiate(createWorld('adventure'), template);
        const play = new SoloPlay(world);
        const frame = play.advance(1 / 60, { ...idleInput, camera: true });
        const sandbox = world.game ? undefined : play;
        const options = sceneOptions({ play, sandbox, filming: undefined });
        expect(options.walker).toEqual(template === 'Sandbox' ? play.walkingView() : undefined);
        const avatars = new PlayerAvatars(disposeTree);
        avatars.dress(explorerLooks.Fox);
        avatars.show(visiblePlayers(frame, undefined), {
            seconds: frame.tick / 60,
            reduced: false,
            activity: options.activity
        });
        expect(avatars.getObjectByName('solo')).toBeInstanceOf(ExplorerModel);
    });
}

it('uses my explorer for walking and riding without dressing other visitors', () => {
    const avatars = new PlayerAvatars(disposeTree);
    const activity = { airborne: false, swimming: false, diving: false, carrying: false, riding: false, look: 0 };
    const me = { id: 'solo', x: 1, y: 2, z: 3, yaw: .7 };
    const visitor = { ...me, id: 'friend' };
    avatars.dress(explorerLooks.Fox);
    avatars.show([me, visitor], { seconds: 1, reduced: false, activity });
    const [fox, friend] = avatars.children;
    expect(fox).toBeInstanceOf(ExplorerModel);
    expect(fox.position.toArray()).toEqual([1, 2, 3]);
    expect(fox.rotation.y).toEqual(.7);
    expect(friend).not.toBeInstanceOf(ExplorerModel);
    avatars.dress(explorerLooks.Diver);
    avatars.show([{ ...me, id: '@local-rider' }, visitor], { seconds: 2, reduced: true, activity: { ...activity, riding: true } });
    expect(avatars.children).toContain(friend);
    expect(avatars.children).not.toContain(fox);
    expect(avatars.getObjectByName('@local-rider')).toBeInstanceOf(ExplorerModel);
    const room = sceneOptions({ play: undefined, sandbox: undefined, filming: undefined });
    avatars.show([me], { seconds: 3, reduced: false, activity: room.activity });
    expect(avatars.children[0]).not.toBeInstanceOf(ExplorerModel);
    avatars.show([]);
    expect(avatars.children).toHaveLength(0);
});
