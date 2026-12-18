import { expect, it } from 'vitest';
import { pictureStory } from '../../../../apps/fjordfall/src/games/picture-story.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = instantiate(createWorld('mine'), 'Delivery');
const ids = world.objects.map((item) => item.id);
it('lets the maker act out a three-picture delivery with unmodified scenery and no clock', () => {
    const before = JSON.stringify(world);
    const story = pictureStory(world, { theme: 'Delivery', ids, order: [0, 1, 2] });
    if (typeof story === 'string') {
        throw Error(story);
    }
    expect(validateWorld(story)).toEqual([]);
    expect(story.game?.seconds).toBe(0);
    const play = new SoloPlay(story);
    const walk = (steps: number) => {
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < steps; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        return frame.game;
    };
    expect(walk(65)?.progress).toContain('1 / 3');
    expect(walk(74)?.inventory).toContain('Bridge');
    expect(walk(110)).toMatchObject({ result: 'solo won', inventory: [] });
    expect(JSON.stringify(world)).toBe(before);
});
it('points to an unavailable key, duplicated role or missing actor before playing', () => {
    const cards = { theme: 'Treasure hunt' as const, ids, order: [0, 2, 1] };
    expect(pictureStory(world, cards)).toMatch(/key.*before/i);
    expect(pictureStory(world, { ...cards, ids: [ids[0], ids[0], ids[1]] })).toMatch(/different/i);
    expect(pictureStory(world, { ...cards, ids: ['deleted', ...ids.slice(1)] })).toMatch(/Guardian/);
});
it('puts the treasure after both guardian and key', () => {
    expect(pictureStory(world, { theme: 'Treasure hunt', ids, order: [1, 2, 0] })).toMatch(/Guardian.*before/);
});
