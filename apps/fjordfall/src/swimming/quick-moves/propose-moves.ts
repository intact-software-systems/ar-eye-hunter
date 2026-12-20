import { proposePower } from '../../abilities/movement-power.ts';
import { motionConflict } from '../../abilities/recipes/motion-conflict.ts';
import { createRecipe } from '../../abilities/recipes/motion-recipe.ts';
import { paintMotion } from '../../abilities/travel/painted-motion.ts';
import {
    activeGait,
    proposeGait,
    proposeTravel,
    type Gait,
    type TravelControl
} from '../../abilities/travel/travel-design.ts';
import { wheelCentres } from '../../abilities/travel/wheel-pixels.ts';
import { suggestSwimmer } from '../../drawing/swimmer-design.ts';
import { PlayObject } from '../../play/play-object.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { createLaunchWorld } from '../../world/launch/use-launch-placement.ts';
import type { Destination } from '../../world/release-creation.ts';
import { prepareLaunch, prepareWaterPlacement } from '../../world/release/launch.ts';
import type { Studio } from '../../world/studio.ts';
import { prepareIsland, swimTrial } from '../prepare-island.ts';

export interface QuickMovesProps {
    readonly studio: Studio;
    readonly source: WorldObject;
}

export interface MoveOffer {
    readonly move: TravelControl | Gait | 'Swim' | 'Step ashore';
    readonly model: WorldObject;
    readonly destination: Destination;
    readonly world: FjordWorld;
    readonly item: WorldObject;
    readonly reason: string;
}

interface MoveChoices {
    readonly source: WorldObject;
    readonly origin: FjordWorld;
    readonly offers: readonly MoveOffer[];
    readonly suggested: MoveOffer | undefined;
    readonly swimIssue: string | undefined;
}

export function proposeMoves({ studio, source }: QuickMovesProps): MoveChoices {
    const { world: origin } = studio.snapshot();
    const offers = proposeTravelMoves(studio, source, origin);
    const swim = proposeSwim(studio, source, origin);
    if (typeof swim !== 'string') {
        offers.push(swim);
    }
    const preferred = resolvePreferredMove(source);
    const local = offers.filter((offer) => offer.destination === origin);
    const candidates = preferred === 'Swim' || !local.length ? offers : local;
    const suggested = candidates.find((offer) => offer.move === preferred) ?? local[0] ?? offers[0];
    const shore = proposeShore(studio, source, origin);
    if (shore) {
        offers.push(shore);
    }
    return { origin, source, offers, suggested, swimIssue: typeof swim === 'string' ? swim : undefined };
}

function proposeShore(studio: Studio, source: WorldObject, origin: FjordWorld): MoveOffer | undefined {
    const destination = 'Archipelago';
    const island = createLaunchWorld(studio, destination);
    const trial = prepareLaunch({
        // Start on the open bank west of the cabin, clear of its overhanging roof.
        source: { ...source, x: 0, z: 16 },
        kind: 'Building',
        destination: { ...island, sketch: origin.sketch },
        nextId: studio.nextId
    });
    if (typeof trial === 'string' || 'issue' in trial) {
        return;
    }
    return { move: 'Step ashore', destination, model: source, item: trial.item, world: trial.world, reason: '' };
}

// The quick route has no wheel chooser. Only fit fresh, unmarked drawings.
function driveNow(studio: Studio, origin: FjordWorld, source: WorldObject) {
    const model = proposeTravel(origin, source, 'Drive');
    if (typeof model === 'string' || source.travelDesign || source.abilities?.enabled.includes('Drive')) {
        return model;
    }
    const joints = wheelCentres(source);
    if (!joints) {
        return model;
    }
    const painted = paintMotion({
        item: model,
        name: 'Drive',
        joints,
        ids: [studio.nextId(), studio.nextId()],
        forward: source.forward || 3
    });
    return typeof painted === 'string' ? model : painted;
}

const landStart = { kind: 'Vehicle', fallback: 'Grasslands' } as const;
const skyStart = { kind: 'Bird', fallback: 'Sky Islands' } as const;

function travelModel({ studio, source }: QuickMovesProps, origin: FjordWorld, move: TravelControl | Gait) {
    if (move === 'Drive') {
        return driveNow(studio, origin, source);
    }
    return move === 'Fly' ? proposeTravel(origin, source, move) : proposeGait(origin, source, move);
}

function proposeTravelMoves(studio: Studio, source: WorldObject, origin: FjordWorld) {
    const offers: MoveOffer[] = [];
    for (const move of ['Fly', 'Drive', 'Walk', 'Crawl'] as const) {
        const model = travelModel({ studio, source }, origin, move);
        if (typeof model === 'string') {
            continue;
        }
        const { kind, fallback } = move === 'Fly' ? skyStart : landStart;
        for (const destination of [origin, fallback] as const) {
            const target = typeof destination === 'string' ? createLaunchWorld(studio, destination) : destination;
            const trial = prepareLaunch({ source: model, origin, kind, destination: target, nextId: studio.nextId });
            if (typeof trial !== 'string' && 'world' in trial) {
                const reason = resolveDestinationReason(origin, destination, 'No clear start here. ');
                offers.push({ move, model, destination, world: trial.world, item: trial.item, reason });
                break;
            }
        }
    }
    return offers;
}

function proposeSwim(studio: Studio, source: WorldObject, origin: FjordWorld): MoveOffer | string {
    const recipe = createRecipe('Swim');
    if (recipe.kind !== 'Swim' || new PlayObject(source).broken) {
        return 'Check your creation before swimming.';
    }
    const conflict = motionConflict(source, recipe);
    if (conflict) {
        return conflict;
    }
    const swimmer = proposePower(origin, source, 'Swim');
    if (!origin.terrain && !origin.game && typeof swimmer !== 'string') {
        const local = prepareWaterPlacement({
            source: { ...swimmer, x: 11, z: -14 },
            origin,
            destination: origin,
            nextId: studio.nextId,
            gridSnap: studio.gridSnap
        });
        if (typeof local !== 'string') {
            return {
                move: 'Swim',
                model: source,
                destination: origin,
                world: local.world,
                item: local.item,
                reason: ''
            };
        }
    }
    let issue = 'Choose Swim to check water and placement.';
    for (const destination of [origin, 'Archipelago'] as const) {
        if (typeof destination !== 'string' && destination.game) {
            continue;
        }
        const prepared = prepareIsland({ studio, item: source }, destination);
        const trial = swimTrial({ prepared, recipe, history: [], route: [] });
        if (trial && !trial.issue) {
            const reason = resolveDestinationReason(origin, destination, 'No clear water here. ');
            return { move: 'Swim', model: source, destination, world: trial.world, item: trial.fish, reason };
        }
        issue = trial?.issue ?? prepared.error ?? issue;
    }
    return issue;
}

function resolveDestinationReason(origin: FjordWorld, destination: Destination, unavailable: string) {
    if (destination === origin) {
        return '';
    }
    return origin.game ? 'Game here. ' : unavailable;
}

function resolvePreferredMove(source: WorldObject): MoveOffer['move'] {
    const enabled = source.abilities?.enabled;
    if (enabled?.includes('Drive')) {
        return activeGait(source) ?? 'Drive';
    }
    if (enabled?.includes('Fly')) {
        return 'Fly';
    }
    return source.swim || suggestSwimmer(source) ? 'Swim' : 'Fly';
}
