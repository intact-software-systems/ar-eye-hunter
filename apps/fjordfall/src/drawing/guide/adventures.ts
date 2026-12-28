import { instantiate } from '../../games/templates.ts';
import { starterTerrain } from '../../terrain/starter-terrain.ts';
import {
    createWorld,
    projectName,
    type FjordWorld
} from '../../world/fjord-world.ts';
import { createTrout } from '../create-trout.ts';

export const adventures = [
    {
        name: 'Fish',
        goal: 'Bring a trout to life in an island lagoon.',
        steps: 'Make 3D → Bring to life → Swim → Choose world → This world → Release fish'
    },
    {
        name: 'Island',
        goal: 'Raise a grass island beside the dock.',
        steps: 'Nature → Coordinates → Raise grass at X 16, Z 34 → Apply brush'
    },
    { name: 'Racing', goal: 'Build a two-round race through the blue gates.', steps: 'Games → Rounds → 2' },
    {
        name: 'Escape room',
        goal: 'Give the next player a clue about the key.',
        steps: 'Games → Ordered quest → Blue key dialogue'
    },
    {
        name: 'Collaboration',
        goal: 'Build a gate with a friend. Each player carries one crate to its matching tower.',
        steps: 'Worlds → Together → Play together → Share copy'
    }
] as const;
export type Adventure = typeof adventures[number];

export function adventureWorld(name: Adventure['name'], id: string, worlds: readonly FjordWorld[]): FjordWorld {
    const world = { ...createWorld(id), name: projectName(name, worlds) };
    if (name === 'Collaboration') {
        return instantiate(world, 'Cooperative building');
    }
    if (name === 'Escape room' || name === 'Racing') {
        return instantiate(world, name === 'Racing' ? 'Race' : 'Escape');
    }
    return { ...world, terrain: starterTerrain('Archipelago'), sketch: name === 'Fish' ? createTrout() : world.sketch };
}

export function achieved(name: Adventure['name'], world: FjordWorld) {
    const game = world.game;
    switch (name) {
        case 'Collaboration':
            // Shared builds require live contributions. A saved world alone cannot prove one.
            return false;
        case 'Fish':
            return world.terrain?.landscape === 'Archipelago' && world.objects.some((item) => !!item.swim);
        case 'Island':
            return world.terrain?.landscape === 'Archipelago' && world.terrain.edits['16,0,34'] === 'Grass';
        case 'Racing':
            return game?.rounds === 2 && game.objectives.filter((goal) => goal.kind === 'Checkpoint').length >= 2 &&
                game.objectives.some((goal) => goal.kind === 'Finish');
        case 'Escape room': {
            if (!game?.quest) {
                return false;
            }
            const [key, exit] = game.objectives;
            return key?.kind === 'Collect' && !!key.dialogue?.trim() && !!key.item &&
                exit?.kind === 'Deliver' && exit.item === key.item;
        }
    }
}
