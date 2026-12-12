import { expect, it } from 'vitest';
import { instantiate, templates } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

for (const template of templates) {
    it('plays ' + template + ' to completion without editing the original', () => {
        const source = createWorld('original');
        const world = instantiate(source, template);
        expect(validateWorld(world)).toEqual([]);
        expect(source.objects).toHaveLength(0);
        const play = new SoloPlay(world);
        const inputs = new Map([['a', { ...idleInput, move: 1 }]]);
        if (template === 'Together') {
            inputs.set('b', { ...idleInput, move: 1 });
        }
        for (let i = 0; i < 280; i++) {
            play.advanceRoom(1 / 60, inputs);
        }
        const result = play.advanceRoom(0, inputs).get('a')!;
        expect(result.game?.result).toContain('won');
        expect(result.game?.scores[0].points).toBeGreaterThan(0);
        expect(new SoloPlay(world).advance(0, idleInput).game?.result).toBe('');
    });
}
it('stops score changes at timeout and refuses missing objectives', () => {
    const scene = instantiate(createWorld('race'), 'Race');
    const game = { ...scene.game!, seconds: 1 };
    expect(validateWorld({ ...scene, objects: [] })).not.toEqual([]);
    const play = new SoloPlay({ ...scene, game });
    for (let i = 0; i < 240; i++) {
        play.advance(1 / 60, { ...idleInput, move: i > 60 ? 1 : 0 });
    }
    const status = play.advance(0, idleInput).game!;
    expect(status.result).toContain('Time');
    expect(status.scores[0].points).toBe(0);
});
