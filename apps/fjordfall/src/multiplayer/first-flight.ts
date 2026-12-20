import { setAbility } from '../abilities/ability.ts';
import { openAdventure } from '../games/outcomes/open-adventure.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { miniatureCopy } from '../world/miniature-copy.ts';
import { stageFace } from './stage-face.ts';

export const flightPlaces = ['The Sleeping Mountain', 'The Festival of Dragons'] as const;

export function firstFlight(source: WorldObject, place: typeof flightPlaces[number]): FjordWorld {
    const world = openAdventure(createWorld('first-flight'), place);
    const base = createObject(world, 'star', { x: 0, z: 8 });
    const { item } = miniatureCopy(base, source);
    const pilot = setAbility({ ...stageFace(source, item), name: 'Star' }, 'Fly', true);
    const star = setAbility(pilot, 'Drive', true);
    const [song, sun, host] = world.objects;
    const endings = ['The ' + host.name + ' sings along', 'Day breaks over the fjord'];
    return {
        ...world,
        name: 'First flight',
        objects: [
            { ...song, name: 'High song', z: 4, height: 2.5, scale: 2 },
            { ...sun, name: 'Low sunrise', x: 0, z: 1, scale: 2 },
            { ...host, z: -4 },
            star
        ],
        game: {
            ...world.game,
            instructions: 'Fly Star to the high song or low sunrise. Land by the ' + host.name + '.',
            objectives: world.game.objectives.map((goal, index) =>
                index < 2 ? { ...goal, dialogue: endings[index] } : goal
            )
        }
    };
}
