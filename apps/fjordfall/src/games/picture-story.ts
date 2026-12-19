import { createTrout } from '../drawing/create-trout.ts';
import { starter, starterPatterns } from '../drawing/guide/starters.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import { festivalTrout, festivalWorld } from './festival.ts';
import type { Objective } from './game-definition.ts';
import { instantiate } from './templates.ts';

export const storyIdeas = {
    Delivery: ['Helper', 'Parcel', 'Destination'],
    Rescue: ['Guide', 'Lost friend', 'Home'],
    'Castle escape': ['Keeper', 'Key', 'Door'],
    'Flying machine': ['Pilot', 'Fuel', 'Hangar'],
    'Restore the village': ['Builder', 'Timber', 'Cottage'],
    'Cloud race': ['Start', 'Cloud gate', 'Finish'],
    'Underwater search': ['Pearl', 'Coral', 'Shell'],
    'Treasure hunt': ['Guardian', 'Key', 'Treasure']
} as const;
export interface StoryCards {
    readonly theme: keyof typeof storyIdeas;
    readonly anyRoute?: boolean;
    readonly ids: readonly string[];
    readonly order: readonly number[];
}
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

export function readStory(world: FjordWorld): StoryCards | undefined {
    const game = world.game;
    if (!game?.quest || !Object.hasOwn(storyIdeas, game.instructions)) {
        return;
    }
    const theme = game.instructions as StoryCards['theme'];
    const steps = game.objectives;
    if (steps.length === 3 && theme === 'Underwater search') {
        const order = steps.map((step) => storyIdeas[theme].findIndex((name) => name === step.item));
        if (!order.includes(-1) && new Set(order).size === 3) {
            return { theme, order, ids: [0, 1, 2].map((slot) => steps[order.indexOf(slot)].object) };
        }
    }
    if (steps.length === 3 && (theme === 'Cloud race' || theme === 'Underwater search')) {
        return { theme, ids: steps.map((step) => step.object), order: [0, 1, 2] };
    }
    const checkpoint = steps.find((step) => step.kind === 'Checkpoint');
    const parcel = steps.find((step) => step.kind === 'Collect');
    const destination = steps.find((step) => step.kind === 'Deliver');
    if (!parcel || !destination) {
        return;
    }
    const helper = checkpoint?.object ??
        world.objects.find((o) => o.id !== parcel.object && o.id !== destination.object)?.id ?? '';
    return {
        theme,
        ids: [helper, parcel.object, destination.object],
        order: steps[0] === parcel && checkpoint ? [1, 0, 2] : [0, 1, 2],
        anyRoute: !checkpoint
    };
}

export function pictureStory(world: FjordWorld, { theme, ids, order, anyRoute }: StoryCards): FjordWorld | string {
    const roles = storyIdeas[theme];
    const route = anyRoute && theme === 'Delivery' ? order.filter((i) => i !== 0) : order;
    const cast = ids.map((id) => world.objects.find((item) => item.id === id));
    for (const index of route) {
        if (!cast[index]) {
            return 'Choose a drawing for ' + roles[index] + '.';
        }
    }
    if (new Set(route.map((index) => ids[index])).size !== route.length) {
        return 'Choose a different drawing for each card.';
    }
    const race = theme === 'Cloud race', search = theme === 'Underwater search';
    if (!race && !search && route.at(-1) !== 2) {
        const missing = route.at(-1)!;
        return 'Move ' + roles[missing] + ' before ' + roles[2] + '.';
    }
    const item = cast[1]!.name.trim() || roles[1];
    const objectives = route.map((index, position): Objective => {
        const goal = { object: ids[index], points: 0, item: '' };
        if (race) {
            return { ...goal, kind: position === 2 ? 'Finish' : 'Checkpoint', dialogue: 'Pass through me!' };
        }
        if (search) {
            return { ...goal, kind: 'Collect', item: roles[index], dialogue: 'Find me in the lagoon.' };
        }
        if (index === 0) {
            return {
                ...goal,
                kind: 'Checkpoint',
                dialogue: position ? 'You found ' + item + '!' : 'Can you find ' + item + '?'
            };
        }
        if (index === 1) {
            return { ...goal, kind: 'Collect', item, dialogue: 'Take me to ' + cast[2]!.name + '.' };
        }
        return { ...goal, kind: 'Deliver', item, dialogue: 'Bring ' + item + ' here.' };
    });
    return {
        ...world,
        game: {
            instructions: theme,
            ...(world.game?.diving ? { diving: true } : {}),
            quest: true,
            seconds: 0,
            goal: 0,
            teams: false,
            spawn: world.game?.spawn ?? { x: 0, z: 10 },
            objectives
        }
    };
}

export function rehearseFrom(world: FjordWorld, start: number): FjordWorld {
    const game = world.game;
    if (!game?.quest || start <= 0 || !game.objectives[start]) {
        return world;
    }
    const objectives = game.objectives.slice(start);
    const delivery = objectives.find((step) => step.kind === 'Deliver');
    if (delivery && !objectives.some((step) => step.kind === 'Collect')) {
        const pickup = game.objectives.find((step) => step.kind === 'Collect' && step.item === delivery.item);
        if (pickup) {
            objectives.unshift(pickup);
        }
    }
    return { ...world, game: { ...game, objectives } };
}
