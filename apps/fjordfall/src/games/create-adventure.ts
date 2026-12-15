import { Either } from '@shared/resilience/Either.ts';

import { setAbility } from '../abilities/ability.ts';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { PlayObject } from '../play/play-space.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { validateWorld } from '../world/world-file.ts';
import { instantiate } from './templates.ts';

export type Adventure = 'Rescue';
export type AdventurePower = 'Drive' | 'Fly';

interface CreateAdventureInput {
    readonly world: FjordWorld;
    readonly source: WorldObject;
    readonly adventure: Adventure;
    readonly power: AdventurePower;
}

export function createAdventure({ world, source, adventure, power }: CreateAdventureInput): Either<string, FjordWorld> {
    const volume = computeVolume(source.sketch);
    if (!volume.count || source.parts?.some((part) => part.hidden) && new PlayObject(source).broken) {
        return Either.ofLeft('Draw or show at least one block to start an adventure.');
    }
    const size = computeSize(volume);
    const scale = Math.max(.5, Math.min(2, 2.6 / Math.max(size.width, size.height, size.depth)));
    const ride = createRide(source, power, scale);
    const course = instantiate(world, adventure);
    const game = course.game!;
    const hazard = game.objectives.find((goal) => goal.kind === 'Hazard')?.object;
    const project = {
        ...course,
        objects: [ride, ...course.objects.map((item) => item.id === hazard ? { ...item, x: 3 } : item)],
        game: {
            ...game,
            instructions: 'Rescue the trout, pass the blue gate and reach the bridge. Avoid red rocks.',
            objectives: game.objectives.map((goal) => {
                if (goal.kind === 'Collect') {
                    return { ...goal, dialogue: 'Come straight ahead and pick me up! Stay low if you fly.' };
                }
                return goal.kind === 'Checkpoint'
                    ? { ...goal, dialogue: 'Go through the blue gate. Avoid the red rocks!' }
                    : goal;
            })
        }
    };
    const issue = validateWorld(project)[0];
    return issue ? Either.ofLeft(issue) : Either.ofRight(project);
}

function createRide(source: WorldObject, power: AdventurePower, scale: number): WorldObject {
    // A ride keeps the artwork and attachments. World links and motion belong to the original project.
    const { group, libraryVersion, behavior, swim, abilities, disabledRules, physics, ...design } = source;
    return setAbility(
        {
            ...design,
            id: 'ride',
            x: 0,
            z: 7,
            turns: (4 - source.forward) % 4,
            height: power === 'Fly' ? .25 : 0,
            scale,
            speed: 6,
            solid: true,
            rules: []
        },
        power,
        true
    );
}
