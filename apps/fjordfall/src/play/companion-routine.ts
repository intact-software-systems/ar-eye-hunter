import type { Terrain } from '../terrain/landscapes.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import type { CompanionPersonality } from '../world/companion-choice.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { crossingRoute } from './crossing-route.ts';
import { outingMood } from './favourite-corner.ts';
import { step } from './participant.ts';
import type { PlaySpace } from './physics/play-space.ts';
import type { PlayObject } from './play-object.ts';
import type { SimulationState } from './session/simulation-state.ts';
import type { CompanionMovement } from './travelling-companion.ts';

export interface RoutineStop extends GroundPoint {
    readonly movement?: CompanionMovement;
    readonly personality?: CompanionPersonality;
    readonly post?: string;
}

export function setRoutines(
    session: SimulationState,
    places: ReadonlyMap<string, RoutineStop>,
    paused: ReadonlySet<string>
) {
    if (session.access || session.game || session.previewMode || session.previewId) {
        return;
    }
    function assign(body: PlayObject) {
        const { id, x, z } = body.item;
        const stopped = paused.has(id);
        if (body.routine) {
            body.routine.paused = stopped;
        }
        if (stopped) {
            return;
        }
        const place = places.get(id);
        const invalidPost = place?.post !== undefined &&
            (place.post === id || !session.world.objects.some((item) => item.id === place.post));
        if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.z) || invalidPost) {
            body.routine = undefined;
            if (body.box.x !== x || body.box.z !== z) {
                body.box = { ...body.box, x, z };
                body.floor = session.terrain ? groundLevel(session.terrain, body.box) : 0;
            }
        }
        else if (
            body.routine?.place.x !== place.x || body.routine.place.z !== place.z ||
            body.routine.place.movement !== place.movement || body.routine.place.post !== place.post ||
            body.routine.place.personality !== place.personality
        ) {
            body.routine = new CompanionRoutine(body.item, place);
        }
    }
    for (const body of session.restingOriginals.keys()) {
        assign(body);
    }
    if (session.companion?.original && !session.companion.travelling) {
        assign(session.companion.body);
    }
}

export class CompanionRoutine {
    readonly place: RoutineStop;
    paused = false;
    private delivery?: 'Carrying' | 'Delivered';

    private stops: GroundPoint[];
    private index = 0;
    private rest = 0;

    constructor(home: GroundPoint, place: RoutineStop) {
        this.place = place;
        this.stops = [place, home];
    }

    get parcel() {
        return this.paused ? undefined : this.delivery;
    }

    private startLap(position: GroundPoint, walker?: GroundPoint) {
        const home = this.stops[this.stops.length - 1];
        const heading = walker ? Math.atan2(position.x - walker.x, position.z - walker.z) : 0;
        const sin = Math.sin(heading), cos = Math.cos(heading);
        // Back off by one lap radius so even a diagonal approach leaves room to turn.
        const radius = this.place.personality === 'Shy' ? .22 : this.place.personality === 'Playful' ? .65 : .4;
        const origin = walker ? { x: position.x + radius * sin, z: position.z + radius * cos } : position;
        const lap = Array.from({ length: 7 }, (_, index) => {
            const angle = (index + 1) * Math.PI / 4;
            const side = radius * Math.sin(angle), forward = radius * (1 - Math.cos(angle));
            return { x: origin.x + side * cos + forward * sin, z: origin.z - side * sin + forward * cos };
        });
        this.stops = [this.place, ...lap, origin, home];
        this.index = 1;
    }

    private crossing?: GroundPoint[] | null;
    private retry = 0;
    private waitUntil = 0;
    private goal?: GroundPoint;
    nextStep(body: PlayObject, space: PlaySpace, tick: number) {
        const goal = this.destination(body.box, space.terrain, tick);
        if (!goal) {
            return;
        }
        if (goal !== this.goal || (this.crossing === null && tick >= this.retry)) {
            this.retry = tick + 60;
            this.goal = goal;
            this.crossing = goal === this.place || goal === this.stops[this.stops.length - 1]
                ? crossingRoute(body, goal, space)
                : undefined;
            if (
                goal === this.place && this.crossing !== null && !this.place.post &&
                space.objects.some((other) => waitForSibling(body, other, goal))
            ) {
                this.waitUntil = tick + 75;
            }
        }
        if (this.crossing === null || tick < this.waitUntil) {
            return;
        }
        while (this.crossing?.length) {
            const point = this.crossing[0];
            if (Math.hypot(point.x - body.box.x, point.z - body.box.z) > .00001) {
                return point;
            }
            this.crossing.shift();
        }
        return goal;
    }
    decoration?: GroundPoint | 'Precise';
    watchingSunset = false;

    destination(position: GroundPoint, terrain?: Terrain, tick = 0) {
        this.watchingSunset = false;
        const home = this.decoration;
        if (this.paused || home === 'Precise' || (home && Math.hypot(home.x - position.x, home.z - position.z) < 2)) {
            return;
        }
        const mood = outingMood(terrain, this.place, tick * step);
        if (mood === 'Sunset') {
            this.watchingSunset = true;
            return;
        }
        if (mood === 'Shelter') {
            const home = this.stops[this.stops.length - 1];
            this.index = 0;
            this.rest = 0;
            if (Math.hypot(home.x - position.x, home.z - position.z) > .00001) {
                return home;
            }
            return;
        }
        if (this.rest > 0) {
            this.rest--;
            return;
        }
        const target = this.stops[this.index];
        if (this.place.post) {
            this.delivery = this.index === 0 ? 'Carrying' : undefined;
        }
        if (Math.hypot(position.x - target.x, position.z - target.z) > .00001) {
            return target;
        }
        if (this.index === 0) {
            if (!this.place.post) {
                this.startLap(position);
                if (this.place.personality) {
                    this.rest = Math.round((mood === 'Explore' ? .4 : 2) / step);
                }
                return;
            }
            this.delivery = 'Delivered';
        }
        this.index++;
        if (this.index === this.stops.length) {
            this.index = 0;
            this.rest = Math.round(4 / step);
        }
        else if (this.index === this.stops.length - 1) {
            this.rest = Math.round((mood === 'Explore' ? .4 : 2) / step);
        }
    }

    blocked(position: GroundPoint, walker: GroundPoint | undefined) {
        if (!this.place.post && this.index === 0 && walker) {
            // Play on the near side of the player, starting at the last safe step.
            this.startLap(position, walker);
            return;
        }
        // Abandon the outing, then retry a blocked way home without forcing a passage.
        this.delivery = undefined;
        this.index = this.stops.length - 1;
        this.rest = Math.round(.5 / step);
    }
}

function waitForSibling(body: PlayObject, other: PlayObject, goal: GroundPoint) {
    const walk = other.routine;
    return !!walk && !walk.paused && !walk.place.post && other.box.width < body.box.width &&
        Math.hypot(walk.place.x - goal.x, walk.place.z - goal.z) < 2 &&
        Math.hypot(other.box.x - body.box.x, other.box.z - body.box.z) < 5;
}
