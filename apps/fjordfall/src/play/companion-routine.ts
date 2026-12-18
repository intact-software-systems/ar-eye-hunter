import { groundLevel } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { step } from './participant.ts';
import type { PlayObject } from './play-object.ts';
import type { SimulationState } from './session/simulation-state.ts';

export function setRoutines(
    session: SimulationState,
    places: ReadonlyMap<string, GroundPoint>,
    paused: ReadonlySet<string>
) {
    if (session.access || session.game || session.previewMode || session.previewId) {
        return;
    }
    function assign(body: PlayObject) {
        const { id, x, z } = body.item;
        if (paused.has(id)) {
            body.routine = undefined;
            return;
        }
        const place = places.get(id);
        if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.z)) {
            body.routine = undefined;
            if (body.box.x !== x || body.box.z !== z) {
                body.box = { ...body.box, x, z };
                body.floor = session.terrain ? groundLevel(session.terrain, body.box) : 0;
            }
        }
        else if (body.routine?.place.x !== place.x || body.routine.place.z !== place.z) {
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
    readonly place: GroundPoint;
    private stops: GroundPoint[];
    private index = 0;
    private rest = 0;

    constructor(home: GroundPoint, place: GroundPoint) {
        this.place = place;
        this.stops = [place, home];
    }

    private startLap(position: GroundPoint, walker?: GroundPoint) {
        const home = this.stops[this.stops.length - 1];
        const heading = walker ? Math.atan2(position.x - walker.x, position.z - walker.z) : 0;
        const sin = Math.sin(heading), cos = Math.cos(heading);
        // Back off by one lap radius so even a diagonal approach leaves room to turn.
        const radius = .4;
        const origin = walker ? { x: position.x + radius * sin, z: position.z + radius * cos } : position;
        const lap = Array.from({ length: 7 }, (_, index) => {
            const angle = (index + 1) * Math.PI / 4;
            const side = radius * Math.sin(angle), forward = radius * (1 - Math.cos(angle));
            return { x: origin.x + side * cos + forward * sin, z: origin.z - side * sin + forward * cos };
        });
        this.stops = [this.place, ...lap, origin, home];
        this.index = 1;
    }

    destination(position: GroundPoint) {
        if (this.rest > 0) {
            this.rest--;
            return;
        }
        const target = this.stops[this.index];
        if (Math.hypot(position.x - target.x, position.z - target.z) > .00001) {
            return target;
        }
        if (this.index === 0) {
            this.startLap(position);
            return;
        }
        this.index++;
        if (this.index === this.stops.length) {
            this.index = 0;
            this.rest = Math.round(4 / step);
        }
        else if (this.index === this.stops.length - 1) {
            this.rest = Math.round(2 / step);
        }
    }

    blocked(position: GroundPoint, walker: GroundPoint | undefined) {
        if (this.index === 0 && walker) {
            // Play on the near side of the player, starting at the last safe step.
            this.startLap(position, walker);
            return;
        }
        // Abandon the outing, then retry a blocked way home without forcing a passage.
        this.index = this.stops.length - 1;
        this.rest = Math.round(.5 / step);
    }
}
