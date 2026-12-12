import { expect, it } from 'vitest';
import { abilityConflict, abilityRules, setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const world = createWorld('bay');
const fish = { ...createObject(world, 'fish', { x: 0, z: 7.6 }), sketch: createTrout() };
const drive = setAbility(fish, 'Drive', true);
it('keeps one drive control and makes horn and lights work on the first trip', () => {
    const again = setAbility(drive, 'Drive', true);
    expect(again).toEqual(drive);
    expect(abilityRules(again).filter((rule) => rule.trigger === 'Interact')).toHaveLength(1);
    const scene = { ...world, objects: [again] };
    expect(validateWorld(scene)).toEqual([]);
    const play = new SoloPlay(scene);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe('fish');
    const frame = play.advance(1 / 60, { ...idleInput, honk: true, lights: true });
    expect(frame.sounds).toEqual(['Horn']);
    expect(frame.poses[0].lit).toBe(true);
});
it('keeps custom rules intact and names conflicting actions before applying', () => {
    const conflict = { ...drive, rules: [{ id: 'gate', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: 'self' }] }] } as const;
    expect(abilityConflict(conflict)).toMatch(/Drive.*Toggle open/);
    expect(validateWorld({ ...world, objects: [conflict] })).toContain(abilityConflict(conflict));
    expect(setAbility(conflict, 'Drive', false).rules).toEqual(conflict.rules);
});
it('rejects malformed configuration, duplicate abilities and incompatible pose owners', () => {
    for (
        const abilities of [{ enabled: ['Drive', 'Drive'], horn: true, lights: true }, { enabled: ['Fly'] }, { enabled: ['Script'], horn: true, lights: true }]
    ) {
        expect(validateWorld({ ...world, objects: [{ ...drive, abilities }] } as unknown as typeof world)).not.toEqual([]);
    }
    expect(abilityConflict(setAbility(drive, 'Follow', true))).toMatch(/Drive.*Follow/);
});
