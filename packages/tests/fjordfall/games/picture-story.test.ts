import { expect, it } from 'vitest';

import { festivalTrout, festivalWorld } from '../../../../apps/fjordfall/src/games/festival.ts';
import {
    pictureStory,
    readStory,
    rehearseFrom
} from '../../../../apps/fjordfall/src/games/story/picture-story.ts';
import { storyStarter } from '../../../../apps/fjordfall/src/games/story/story-starter.ts';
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

it('can require only the parcel and destination for either driving or flying', () => {
    for (const power of ['Drive', 'Fly'] as const) {
        const course = festivalWorld({ event: 'Delivery Challenge', id: 'river', power, width: 3, art: [festivalTrout] });
        const [parcel, bridge, bank] = course.objects.slice(1);
        const story = pictureStory(course, { theme: 'Delivery', ids: [bridge.id, parcel.id, bank.id], order: [0, 1, 2], anyRoute: true });
        if (typeof story === 'string') {
            throw Error(story);
        }
        expect(story.game?.objectives.map((step) => step.kind)).toEqual(['Collect', 'Deliver']);
        const play = new SoloPlay(story);
        play.startAtCreation('ride');
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < 360 && !frame.game?.result; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        expect(frame.game?.result).toContain('won');
        expect(frame.game?.inventory).toEqual([]);
    }
});
it('keeps each starter editable and playable with the right objectives', () => {
    for (
        const theme of [
            'Castle escape',
            'Underwater search',
            'Treasure hunt',
            'Rescue',
            'Flying machine',
            'Cloud race',
            'Restore the village',
            'Delivery'
        ] as const
    ) {
        const source = storyStarter(createWorld('new'), theme);
        const selected = source.objects.filter((item) => item.id !== 'ride').slice(0, 3);
        const story = pictureStory(source, { theme, ids: selected.map((item) => item.id), order: [0, 1, 2] });
        if (typeof story === 'string') {
            throw Error(story);
        }
        expect(validateWorld(story), theme).toEqual([]);
        expect(story.game?.objectives.length).toBe(3);
        expect(story.game?.objectives[2].kind).toBe(theme === 'Cloud race' ? 'Finish' : theme === 'Underwater search' ? 'Collect' : 'Deliver');
    }
});
it('remembers the chosen cast in a saved race and permits reordering its gates freely', () => {
    const sample = storyStarter(createWorld('cast'), 'Cloud race');
    const markers = sample.objects.slice(1).map((item) => item.id);
    const saved = pictureStory(sample, { theme: 'Cloud race', ids: markers, order: [2, 0, 1] });
    if (typeof saved === 'string') {
        throw Error(saved);
    }
    expect(readStory(saved)).toMatchObject({ theme: 'Cloud race', ids: [markers[2], markers[0], markers[1]] });
});

it('keeps the parcel in a final rehearsal without shortening the real story', () => {
    const story = pictureStory(world, { theme: 'Delivery', ids, order: [0, 1, 2] });
    if (typeof story === 'string') {
        throw Error(story);
    }
    const trial = rehearseFrom(story, 2);
    expect(trial.game?.objectives.map((o) => o.kind)).toEqual(['Collect', 'Deliver']);
    expect(story.game?.objectives).toHaveLength(3);
    expect(validateWorld(trial)).toEqual([]);
});
it('recovers reordered search roles on reopening', () => {
    const source = storyStarter(createWorld('sea'), 'Underwater search');
    const story = pictureStory(source, { theme: 'Underwater search', ids: source.objects.slice(0, 3).map((o) => o.id), order: [1, 0, 2] });
    if (typeof story === 'string') {
        throw Error(story);
    }
    expect(readStory(story)?.order).toEqual([1, 0, 2]);
    expect(rehearseFrom(story, 2).game?.objectives).toHaveLength(1);
});
