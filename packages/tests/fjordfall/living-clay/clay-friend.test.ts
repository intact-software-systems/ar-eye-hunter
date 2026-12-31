import {
    assert,
    expect,
    it
} from 'vitest';

import { ClayFriend } from '../../../../apps/fjordfall/living-clay/clay-friend.ts';
import { ClayVolume } from '../../../../apps/fjordfall/living-clay/clay-volume.ts';

function sampleWalk(width: number, height: number) {
    const volume = ClayVolume.fromOutline([
        { x: -width, y: -height },
        { x: width, y: -height },
        { x: width, y: height },
        { x: -width, y: height }
    ]);
    assert(volume);
    const friend = new ClayFriend();
    friend.show(volume, [], true);
    friend.pose(0, { awake: true, moving: false, flying: false });
    const ground = friend.model.position.y;
    let lift = 0;
    let sway = 0;
    for (let frame = 0; frame < 60; frame++) {
        friend.pose(frame / 60, { awake: true, moving: true, flying: false });
        lift = Math.max(lift, friend.model.position.y - ground);
        sway = Math.max(sway, Math.abs(friend.model.rotation.z));
    }
    friend.body.geometry.dispose();
    return { lift, sway };
}

it('lets tall drawings spring higher and wide drawings waddle more', () => {
    const tall = sampleWalk(.55, 1);
    const wide = sampleWalk(1, .55);
    expect(tall.lift).toBeGreaterThan(wide.lift);
    expect(wide.sway).toBeGreaterThan(tall.sway);
    expect(wide.sway).toBeLessThan(.2);
    expect(tall.lift).toBeLessThan(.35);
});
