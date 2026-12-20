import { expect, it } from 'vitest';

import { littleFjordVillage } from '../../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { millTrail } from '../../../../apps/fjordfall/src/home/trails/mill-trail.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';

for (const aspect of [390 / 844, 320 / 568]) {
    it('keeps the port light, both banks and market clear of the side controls on arrival at ' + aspect, () => {
        const play = new SoloPlay(littleFjordVillage('home'));
        const { camera } = play.advance(1 / 60, { ...idleInput, aspect });
        for (const [x, z] of [[-2, 5], [-2, 2], [2, 0], [0, -5]]) {
            const p = { x: x - camera.x, y: -camera.y, z: z - camera.z };
            expect(frustum({ ...camera, aspect: aspect * .86 }).every((check) => check(p) >= 0), JSON.stringify(camera)).toBe(true);
        }
    });
    it('keeps an uneven wide motor and waterwheel together on arrival at ' + aspect, () => {
        const wing = extrude(['2'.repeat(32), ' 222'], 2);
        const play = new SoloPlay(millTrail('mill', wing, true));
        const { camera } = play.advance(1 / 60, { ...idleInput, aspect });
        for (const [x, z] of [[-1.72, 4], [2.7, -1.2]]) {
            const p = { x: x - camera.x, y: -camera.y, z: z - camera.z };
            expect(frustum({ ...camera, aspect: aspect * .88 }).every((check) => check(p) >= 0), JSON.stringify(camera)).toBe(true);
        }
    });
}

it('keeps the ordinary eye point on wide displays and when the bank behind is blocked', () => {
    const village = littleFjordVillage('test');
    const wall = {
        ...village,
        terrain: { ...village.terrain!, edits: { ...village.terrain!.edits, '0,0,11': 'Rock' as const, '0,1,11': 'Rock' as const, '0,2,11': 'Rock' as const } }
    };
    for (const [world, aspect] of [[village, 1.5], [wall, .46]] as const) {
        const play = new SoloPlay(world);
        expect(play.advance(1 / 60, { ...idleInput, aspect }).camera.z).toBeLessThan(11);
    }
});

it('shows both ends of a wide rotor to the second arrival beside the host', () => {
    const sketch = extrude(['2'.repeat(64), ' 222'], 2);
    const world = millTrail('room', sketch, true);
    for (const aspect of [390 / 844, 320 / 568]) {
        const play = new SoloPlay(world);
        const input = { ...idleInput, aspect };
        play.advanceRoom(1 / 60, new Map([['host', input]]));
        const inputs = new Map([['host', input], ['guest', input]]);
        const frame = play.advanceRoom(1 / 60, inputs).get('guest')!;
        const camera = frame.camera;
        const near = world.objects.find((item) => item.id === 'invention')!;
        for (const [x, z] of [[near.x - 1.6, 4], [2.7, -1.2]]) {
            const p = { x: x - camera.x, y: -camera.y, z: z - camera.z };
            expect(
                frustum({ ...camera, aspect: aspect * .91 }).every((check) => check(p) >= 0),
                JSON.stringify({ camera, near: near.x, players: frame.players.map((p) => [p.x, p.z]) })
            ).toBe(true);
        }
    }
});

it('leaves the visitor in control when approaching the motor from the second lane', () => {
    const play = new SoloPlay(millTrail('room', undefined, true));
    const input = { ...idleInput, aspect: 390 / 844 };
    play.advanceRoom(1 / 60, new Map([['host', input]]));
    const pair = new Map([['host', input], ['guest', { ...input, move: 1 }]]);
    let guest = play.advanceRoom(1 / 60, pair).get('guest')!;
    for (let tick = 1; tick < 130 && !guest.prompt.includes('motor'); tick++) {
        guest = play.advanceRoom(1 / 60, pair).get('guest')!;
    }
    expect(guest.prompt).toContain('motor');
    expect(guest.camera.yaw).toBe(0);
});
