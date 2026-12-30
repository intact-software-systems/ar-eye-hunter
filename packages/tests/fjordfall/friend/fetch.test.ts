import { expect, it } from 'vitest';
import { Fetch } from '../../../../apps/fjordfall/friend/fetch.ts';
import { Walk } from '../../../../apps/fjordfall/friend/walk.ts';

it('chases the throw across the island then returns it to a moving explorer', () => {
    const walk = new Walk();
    const game = new Fetch(walk.explorer);
    walk.go({ x: -2, z: 2 });
    let reached = false;
    let carried = false;
    for (let i = 0; i < 200; i++) {
        game.step(.04, walk, 'waddle');
        reached ||= walk.friend.x > 2;
        carried ||= game.carrying;
        expect(Math.hypot(game.ball.x, game.ball.z)).toBeLessThanOrEqual(4.25);
        if (game.done) {
            break;
        }
    }
    expect([reached, carried, game.done]).toEqual([true, true, true]);
    expect(Math.hypot(walk.friend.x + 2, walk.friend.z - 2)).toBeCloseTo(2, 1);
});
