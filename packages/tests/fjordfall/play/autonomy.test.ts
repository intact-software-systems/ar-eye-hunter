import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { behaviors, defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const fish = { ...createObject(world, 'agent', { x: 0, z: 5 }), sketch: createTrout() };
const box = { ...fish, id: 'box', z: 3 };
const dock = { ...fish, id: 'dock', z: 0 };
for (const kind of behaviors) {
    it('replays ' + kind + ' deterministically', () => {
        const behavior = { ...defaultBehavior(fish), kind, target: 'box', destination: 'dock', home: { x: 4, z: 5 }, route: [{ x: 3, z: 5 }], range: 8 };
        const scene = { ...world, objects: [{ ...fish, behavior }, box, dock] };
        expect(validateWorld(scene)).toEqual([]);
        function replay(hz: number) {
            const play = new SoloPlay(scene);
            for (let i = 0; i < hz; i++) {
                play.advance(1 / hz, idleInput);
            }
            return play.advance(0, idleInput).poses;
        }
        const poses = replay(60);
        expect(replay(30)).toEqual(poses);
        expect(replay(144)).toEqual(poses);
        const agent = poses.find((p) => p.id === 'agent')!;
        if (kind === 'React') {
            expect(agent.lit).toBe(true);
        }
        else {
            expect(Math.hypot(agent.x, agent.z - 5)).toBeGreaterThan(0.1);
        }
    });
}

it('rejects dangling and cyclic movement targets while allowing an unfinished selection', () => {
    const seek = { ...defaultBehavior(fish), kind: 'Seek' as const };
    const agent = { ...fish, behavior: { ...seek, target: box.id } };
    expect(validateWorld({ ...world, objects: [{ ...fish, behavior: seek }] })).toEqual([]);
    expect(validateWorld({ ...world, objects: [agent] })).not.toEqual([]);
    const other = { ...box, behavior: { ...seek, kind: 'Carry' as const, target: agent.id, destination: dock.id } };
    expect(validateWorld({ ...world, objects: [agent, other, dock] })).not.toEqual([]);
    expect(validateWorld({ ...world, objects: [agent, box] })).toEqual([]);
});
