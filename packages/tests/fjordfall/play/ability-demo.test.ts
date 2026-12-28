import { expect, it } from 'vitest';
import { AbilityDemo } from '../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { abilities, defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('demo');
const fish = { ...createObject(world, 'fish', { x: 3, z: 2 }), sketch: createTrout() };
const other = { ...fish, id: 'destination', x: 10 };
for (const name of abilities) {
    it('plays a finite ' + name + ' demonstration with the selected model and isolates other rules', () => {
        const source = {
            ...fish,
            abilities: { ...defaults, enabled: [name, 'Play sound'] as const, sound: 'Chime' as const, destination: other.id, route: [{ x: 6, z: 2 }] },
            rules: [{ id: 'beep', trigger: 'Timer', seconds: .5, actions: [{ kind: 'Play sound', target: 'self', sound: 'Horn' }] }] as const
        };
        const project = { ...world, objects: [source, other] };
        const original = structuredClone(project);
        const demo = new AbilityDemo(project, source, name);
        expect(demo.world.objects[0].sketch).toEqual(source.sketch);
        expect(demo.world.objects[0].abilities?.enabled).toEqual([name]);
        const start = demo.advance(0);
        expect(demo.advance(0)).toEqual(start);
        const sounds: string[] = [];
        let launched = false;
        for (let i = 0; i < 150; i++) {
            const frame = demo.advance(1 / 30);
            sounds.push(...frame.sounds);
            if (frame.players.some((avatar) => avatar.y > .2)) {
                launched = true;
            }
        }
        expect(demo.complete).toBe(true);
        expect(demo.result).toBe(name);
        if (name === 'Bounce') {
            expect(launched).toBe(true);
        }
        expect(sounds).toEqual(name === 'Play sound' ? ['Chime'] : []);
        expect(demo.advance(0)).toEqual(demo.advance(1));
        expect(project).toEqual(original);
    });
}

it('keeps a high launch and the creation in view throughout the demo', () => {
    const demo = new AbilityDemo(world, { ...fish, abilities: { ...defaults, enabled: ['Bounce'], strength: 20 } }, 'Bounce');
    let peak = 0;
    for (let tick = 0; tick < 210; tick++) {
        const { players, poses, camera } = demo.advance(1 / 60);
        const body = poses.find((p) => p.id === fish.id)!;
        const actor = players[0];
        peak = Math.max(peak, actor.y);
        for (const point of [body, actor, { ...actor, y: actor.y + 1.8 }]) {
            const relative = { x: point.x - camera.x, y: point.y - camera.y, z: point.z - camera.z };
            expect(frustum({ ...camera, aspect: 1.5 }).every((test) => test(relative) > 0)).toBe(true);
        }
    }
    expect(peak).toBeGreaterThan(18);
});
