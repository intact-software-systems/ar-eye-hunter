import { expect, it } from 'vitest';

import { questWarnings } from '../../../../apps/fjordfall/src/games/editor/quest.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { readWorldFile, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const treasure = instantiate(createWorld('quest'), 'Treasure');
const [amber, topaz, sun] = treasure.game!.objectives;
const quest = {
    ...treasure.game!,
    quest: true,
    goal: 10,
    objectives: [{ ...topaz, dialogue: 'Find me first!' }, amber, sun]
};
const world = { ...treasure, game: quest };

it('obeys the authored order even through a score threshold, reload and replay', async () => {
    expect(validateWorld(world)).toEqual([]);
    const saved = JSON.stringify(world);
    const file = await readWorldFile(new File([saved], 'quest.json'));
    const play = new SoloPlay(file.right!);
    const touch = (z: number) => {
        const view = play.advance(0, idleInput);
        for (let i = 0; i < 300; i++) {
            const frame = play.advance(1 / 60, { ...idleInput, move: view.camera.z > z ? 1 : -1 });
            if (Math.abs(frame.camera.z - z) < .05) {
                return frame.game;
            }
        }
        throw Error('Could not reach step');
    };
    expect(touch(7)).toMatchObject({ inventory: [], instruction: 'Topaz says “Find me first!”', progress: 'Quest 0 / 3 · Collect Topaz' });
    expect(touch(2)).toMatchObject({ inventory: ['Topaz'], result: '', progress: 'Quest 1 / 3 · Collect Amber' });
    expect(touch(7)).toMatchObject({ inventory: ['Topaz', 'Amber'], result: '' });
    expect(touch(-3)).toMatchObject({ result: 'solo won', progress: '3 / 3' });
    expect(new SoloPlay(world).advance(0, idleInput).game?.inventory).toEqual([]);
    expect(JSON.stringify(world)).toBe(saved);
});

it('gives each rescuer their own dialogue and skips hazards in the step count', () => {
    const rescue = instantiate(createWorld('quest'), 'Rescue');
    expect(rescue.game?.quest).toBe(true);
    const play = new SoloPlay(rescue);
    const inputs = new Map([['a', { ...idleInput, move: 1 }], ['b', idleInput]]);
    for (let i = 0; i < 102; i++) {
        play.advanceRoom(1 / 60, inputs);
    }
    const frames = play.advanceRoom(0, inputs);
    expect(frames.get('a')?.game?.progress).toBe('Quest 1 / 3 · Reach Safe bank');
    expect(frames.get('a')?.game?.instruction).toContain('Safe bank says');
    expect(frames.get('b')?.game?.instruction).toContain('Stranded trout says');
    expect(frames.get('b')?.game?.progress).toBe('Quest 0 / 3 · Collect Stranded trout');
});

it('keeps shared build sites and simultaneous switches out of personal quests', () => {
    for (const template of ['Cooperative building', 'Together'] as const) {
        const source = instantiate(createWorld('quest'), template);
        const issues = validateWorld({ ...source, game: { ...source.game!, quest: true } });
        expect(issues).toContain('Remove Build and Switch objectives before starting an ordered quest.');
    }
});

it('rejects overlong dialogue in a transferred world', async () => {
    const invalid = { ...world, game: { ...quest, objectives: [{ ...amber, dialogue: 'x'.repeat(113) }] } };
    expect((await readWorldFile(new File([JSON.stringify(invalid)], 'bad.json'))).left).toBeTruthy();
});

it('warns before a delivery or craft consumes an unavailable supply in the quest order', () => {
    const make = { ...sun, kind: 'Craft' as const, item: 'Charm', ingredients: ['Amber', 'Topaz'] as const };
    const drop = { ...topaz, object: 'dock', kind: 'Deliver' as const, item: 'Charm' };
    const repeat = { ...drop, object: 'another' };
    expect(questWarnings(treasure.objects, [amber, topaz, make, drop, repeat])).toEqual(
        new Map([
            ['another', 'Supply Charm before this step.']
        ])
    );
    expect(questWarnings(treasure.objects, [make, amber, topaz, drop]).get(make.object)).toBe('Supply Amber and Topaz before this step.');
    expect(questWarnings(treasure.objects, [{ ...drop, item: '' }]).get(drop.object)).toBe('Choose an item to deliver.');
});

it('treats a repeatable rule gift as available without assuming it is already in the bag', () => {
    const giver = {
        ...treasure.objects[0],
        rules: [{
            id: 'gift',
            trigger: 'Interact',
            actions: [{ kind: 'Give item', target: 'self', name: 'Charm' }]
        }] as const
    };
    const make = { ...sun, kind: 'Craft' as const, item: 'Charm', ingredients: ['Amber', 'Topaz'] as const };
    const drop = { ...topaz, object: 'dock', kind: 'Deliver' as const, item: 'Charm' };
    const steps = [amber, topaz, make, drop, { ...drop, object: 'another' }];
    expect(questWarnings([giver, ...treasure.objects.slice(1)], steps)).toEqual(new Map());
});
