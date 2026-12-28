import { createTrout } from '../../drawing/create-trout.ts';
import { starter, starterPatterns } from '../../drawing/guide/starters.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { festivalTrout, festivalWorld } from '../festival.ts';
import { instantiate } from '../templates.ts';
import { storyIdeas, type StoryCards } from './picture-story.ts';

export function storyStarter(world: FjordWorld, theme: StoryCards['theme']): FjordWorld {
    if (theme === 'Underwater search') {
        return instantiate(world, 'Underwater adventure');
    }
    const flight = theme === 'Flying machine' || theme === 'Cloud race';
    const sample = flight
        ? festivalWorld({
            id: world.id,
            width: 3,
            event: 'Impossible Race',
            power: 'Fly',
            art: [{ ...festivalTrout, sketch: starter(starterPatterns.Plane) }]
        })
        : instantiate(world, 'Delivery');
    const drawings = [
        createTrout(),
        starter([' YY', 'Y  Y', 'Y  YYYYYYYYY', ' YY     Y Y']),
        theme === 'Castle escape'
            ? starter(starterPatterns.Door)
            : starter(['  YYYYYYY', ' YYYYYYYYY', 'NNNNWWWNNNN', 'YYYYWWWYYYY', 'YYYYYYYYYYY'])
    ];
    const objects = sample.objects.map((item, i) => {
        if (item.id === 'ride') {
            return { ...item, name: 'My plane' };
        }
        const slot = flight ? i - 1 : i;
        const name = storyIdeas[theme][slot];
        let sketch = item.sketch;
        if (theme === 'Castle escape' || theme === 'Treasure hunt') {
            sketch = drawings[slot];
        }
        if (theme === 'Rescue' && slot === 1) {
            sketch = drawings[0];
        }
        if ((theme === 'Rescue' || theme === 'Restore the village') && slot === 2) {
            sketch = starter(starterPatterns.House);
        }
        return { ...item, name, sketch };
    });
    return { ...sample, objects, sketch: world.sketch };
}
