import { Either } from '@shared/resilience/Either.ts';

import { setAbility } from '../abilities/ability.ts';
import {
    withGait,
    withoutGait,
    type Gait
} from '../abilities/travel/travel-design.ts';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { starter } from '../drawing/guide/starters.ts';
import { PlayObject } from '../play/play-object.ts';
import { scoreOf } from '../rules/tunes.ts';
import {
    createTerrain,
    type Terrain,
    type TerrainMaterial
} from '../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import { validateWorld } from '../world/world-file.ts';
import { brokenBridge } from './broken-bridge.ts';
import { floodedVillage } from './creative/flooded-village.ts';
import { lostColours } from './creative/lost-colours.ts';
import { sleepingGiant } from './creative/sleeping-giant.ts';
import { createCloudKingdom } from './fantasy/create-cloud-kingdom.ts';
import { createDeepBlue } from './fantasy/create-deep-blue.ts';
import { createDragonIsland } from './fantasy/create-dragon-island.ts';
import { createEnchantedForest } from './fantasy/create-enchanted-forest.ts';
import { createForgottenValley } from './fantasy/create-forgotten-valley.ts';
import { fantasyDestination } from './fantasy/destination.ts';
import { journeyFor } from './fantasy/journey-for.ts';
import type { Objective } from './game-definition.ts';
import { instantiate } from './templates.ts';

export type Adventure =
    | 'The Sleeping Giant'
    | 'The Lost Colours'
    | 'The Flooded Village'
    | 'Rescue'
    | 'The Lost Lighthouse'
    | 'The Broken Bridge'
    | 'The Deep Blue'
    | 'Cloud Kingdom'
    | 'Dragon Island'
    | 'The Enchanted Forest'
    | 'The Forgotten Valley';
export type AdventurePower = 'Drive' | 'Fly' | 'Boat' | Gait;

function createCrossing(rocky: boolean): readonly Objective[] {
    return [
        {
            kind: 'Collect',
            object: 'sunstone',
            item: 'Sunstone',
            points: 10,
            dialogue: 'Sail ahead or fly low to pick me up. The lighthouse needs my spark!'
        },
        {
            kind: 'Checkpoint',
            object: 'sea-gate',
            item: '',
            points: 10,
            dialogue: rocky
                ? 'Steer around Split Rock or fly over it. Come back down for the blue gate!'
                : 'Pass between the blue posts with the Sunstone.'
        },
        {
            kind: 'Deliver',
            object: 'lighthouse',
            item: 'Sunstone',
            points: 10,
            dialogue: 'Touch the lantern at the pier to relight my beacon!'
        }
    ];
}

interface CreateAdventureInput {
    readonly world: FjordWorld;
    readonly source: WorldObject;
    readonly adventure: Adventure;
    readonly power: AdventurePower;
    readonly rocky?: boolean;
}

export function createAdventure(
    { world, source, adventure, power, rocky = false }: CreateAdventureInput
): Either<string, FjordWorld> {
    if (adventure === 'Rescue' && power === 'Boat') {
        return Either.ofLeft('Choose Drive or Fly to cross the bridge.');
    }
    if (adventure === 'The Lost Lighthouse' && power !== 'Fly' && power !== 'Boat') {
        return Either.ofLeft('Choose Boat or Fly to cross the water.');
    }
    if (adventure === 'The Broken Bridge' && power !== 'Fly') {
        return Either.ofLeft('Choose Fly to use the hanging gripper.');
    }
    const journey = journeyFor(adventure);
    if (journey && !journey.powers.some((option) => option === power)) {
        return Either.ofLeft('Choose ' + journey.powers.join(' or ') + ' for ' + journey.name + '.');
    }
    if (adventure === 'The Broken Bridge' && source.parts?.filter((part) => !part.whole).length === 32) {
        return Either.ofLeft('Free one part slot for the flying gripper or choose another drawing.');
    }
    const volume = computeVolume(source.sketch);
    if (!volume.count || source.parts?.some((part) => part.hidden) && new PlayObject(source).broken) {
        return Either.ofLeft('Draw or show at least one block to start an adventure.');
    }
    const size = computeSize(volume);
    const scale = Math.max(.5, Math.min(2, 2.6 / Math.max(size.width, size.height, size.depth)));
    const ride = createRide(source, power, scale);
    const project = buildCourse({ adventure, world, ride, rocky, source });
    const issue = validateWorld(project)[0];
    return issue ? Either.ofLeft(issue) : Either.ofRight(project);
}

interface CourseInput {
    readonly source: WorldObject;
    readonly adventure: Adventure;
    readonly world: FjordWorld;
    readonly ride: WorldObject;
    readonly rocky: boolean;
}

function buildCourse({ adventure, world, ride, rocky, source }: CourseInput) {
    switch (adventure) {
        case 'The Sleeping Giant':
            return sleepingGiant(
                world,
                ride,
                source.abilities?.enabled.includes('Play sound') && scoreOf(source.abilities.sound)
                    ? source.abilities.sound
                    : undefined
            );
        case 'The Lost Colours':
            return lostColours(world, ride);
        case 'The Flooded Village':
            return floodedVillage(world, ride, createChannel());
        case 'Rescue':
            return createRescue(world, ride);
        case 'The Lost Lighthouse':
            return createLighthouse(world, ride, rocky);
        case 'The Broken Bridge':
            return brokenBridge(world, ride);
        case 'The Enchanted Forest':
            return createEnchantedForest(world, ride);
        case 'The Forgotten Valley':
            return createForgottenValley(world, ride);
        case 'Cloud Kingdom':
            return createCloudKingdom(world, ride);
        case 'Dragon Island':
            return createDragonIsland(world, ride);
        case 'The Deep Blue':
            return createDeepBlue(world, ride);
    }
}

export function adventureFor(world: FjordWorld): Adventure | undefined {
    const { game } = world;
    if (!game?.quest || game.teams || (game.rounds ?? 1) > 1 || !world.objects.some((item) => item.id === 'ride')) {
        return;
    }
    const destination = fantasyDestination(game);
    if (destination) {
        return destination;
    }
    const [pickup, gate, third, fourth] = game.objectives;
    if (pickup?.kind !== 'Collect' || gate?.kind !== 'Checkpoint') {
        return;
    }
    if (
        pickup.object === 'marker-0' && pickup.item === 'Trout' && gate.object === 'marker-1' &&
        third?.kind === 'Hazard' && fourth?.kind === 'Deliver' && fourth.object === 'marker-3'
    ) {
        return 'Rescue';
    }
    if (
        pickup.object === 'sunstone' && gate.object === 'sea-gate' && third?.kind === 'Deliver' &&
        third.object === 'lighthouse'
    ) {
        return 'The Lost Lighthouse';
    }
}

function createRescue(world: FjordWorld, ride: WorldObject): FjordWorld {
    const course = instantiate(world, 'Rescue');
    const game = course.game!;
    const hazard = game.objectives.find((goal) => goal.kind === 'Hazard')?.object;
    return {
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
}

function createRide(source: WorldObject, power: AdventurePower, scale: number): WorldObject {
    // A ride keeps the artwork and attachments. World links and motion belong to the original project.
    const { group, libraryVersion, behavior, swim, abilities, disabledRules, physics, ...design } = source;
    const ride = {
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
    };
    if (power === 'Fly' || power === 'Boat') {
        return setAbility(ride, power === 'Boat' ? 'Float' : 'Fly', true);
    }
    const ground = power === 'Drive'
        ? withoutGait(ride)
        : withGait(ride, { kind: power });
    return setAbility(ground, 'Drive', true);
}

function createChannel(): Terrain {
    // Cut through the flat spawn clearing into the natural channel leading to the island.
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -9; x < 9; x++) {
        for (let z = -7; z <= 8; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
            edits[[x, -2, z].join(',')] = 'Water';
        }
    }
    return { ...createTerrain('Archipelago', 256, 174), night: true, fog: 5, edits };
}

function createSplitRock(world: FjordWorld): WorldObject {
    return {
        ...createObject(world, 'split-rock', { x: 0, z: -4.5 }),
        name: 'Split Rock',
        material: 'Stone',
        sketch: starter([' W', ' WW  W', ' WR WW', ' RN RW', 'NRN NR', 'NNRWRN', 'NNNRNN', 'BNNNNB'])
    };
}

function createLighthouse(world: FjordWorld, ride: WorldObject, rocky: boolean): FjordWorld {
    const sunstone = starter(['   Y', '  YWY', ' YWWWY', 'YWWWWWY', ' YWWWY', '  YWY', '   Y']);
    const gate = starter([
        'NBBB       BBBN',
        'BWW         WWB',
        'B             B',
        'B             B',
        'B             B',
        'B             B',
        'N             N'
    ]);
    const lantern = starter(['  NNN', ' N   N', 'NNNNNNN', ' NYWYN', ' NYWYN', ' NYYYN', 'NNNNNNN']);
    return {
        ...world,
        terrain: createChannel(),
        objects: [
            ride,
            ...(rocky ? [createSplitRock(world)] : []),
            { ...createObject(world, 'sunstone', { x: 0, z: 1 }), name: 'Sunstone', sketch: sunstone, solid: false },
            {
                ...createObject(world, 'sea-gate', { x: 0, z: -9 }),
                name: 'Sea gate',
                sketch: gate,
                solid: false,
                scale: 1.4
            },
            {
                ...createObject(world, 'lighthouse', { x: 0, z: -20 }),
                name: 'Lost Lighthouse',
                sketch: lantern,
                solid: false,
                scale: .75
            }
        ],
        game: {
            quest: true,
            teams: false,
            goal: 0,
            seconds: 0,
            spawn: { x: 0, z: 10 },
            objectives: createCrossing(rocky),
            instructions: 'Carry the Sunstone through the sea gate to relight the Lost Lighthouse.'
        }
    };
}
