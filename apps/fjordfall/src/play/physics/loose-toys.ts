import { groundLevel } from '../../terrain/voxel-world.ts';
import { onGround, overlaps } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';
import { blocked } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import { moveParcel, releaseParcel } from './transport-motion.ts';

export const toyMoves = ['Place', 'Roll', 'Toss'] as const;
type Move = typeof toyMoves[number];

interface Aim {
    readonly body: PlayObject;
    readonly x: number;
    readonly z: number;
    readonly bottom: number;
    readonly base?: PlayObject;
}

interface Flight {
    readonly aim: Aim;
    readonly start: number;
    readonly mode: Move;
    readonly x: number;
    readonly z: number;
    readonly bottom: number;
}

interface TowerPart {
    readonly body: PlayObject;
    readonly base?: PlayObject;
    readonly origin: Pick<PlayObject, 'box' | 'floor' | 'altitude' | 'placementHeight'>;
}

function loose(body: PlayObject) {
    const { item } = body;
    return item.abilities?.enabled.includes('Pick up') && item.solid && !item.behavior &&
        !item.swim && !body.routine && !body.open && !body.broken;
}

export class LooseToys {
    private readonly session: SimulationState;
    private choice: Move = 'Place';
    private flight?: Flight;
    private last?: PlayObject;
    private tower?: TowerPart[];
    private readonly falling = new Map<PlayObject, number>();
    private readonly stacked = new Map<PlayObject, PlayObject>();
    constructor(session: SimulationState) {
        this.session = session;
    }

    private get player() {
        const s = this.session;
        if (!s.game && !s.access && !s.previewId && !s.previewMode && !s.challenge) {
            return s.players.get('solo');
        }
    }

    choose = (mode: Move) => {
        if (!this.flight) {
            this.choice = mode;
        }
    };

    get active() {
        return !!this.flight;
    }

    private aim(): Aim | undefined {
        const player = this.player;
        const body = player?.held;
        if (!player || !body || !loose(body) || this.flight) {
            return;
        }
        const space = this.session.space();
        const distance = Math.hypot(body.box.width, body.box.depth) / 2 +
            (this.choice === 'Place' ? 1.9 : this.choice === 'Roll' ? 4 : 5);
        const box = {
            ...body.box,
            x: player.pedestrian.x - Math.sin(player.yaw) * distance,
            z: player.pedestrian.z - Math.cos(player.yaw) * distance
        };
        const floor = space.terrain ? groundLevel(space.terrain, box) : onGround(box) ? 0 : undefined;
        if (floor === undefined || floor <= -256) {
            return;
        }
        let base: PlayObject | undefined;
        if (this.choice === 'Place') {
            for (const other of space.objects) {
                if (!loose(other) || !availableCargo(other, space) || !overlaps(other.box, box)) {
                    continue;
                }
                if (!base || other.deck > base.deck) {
                    base = other;
                }
            }
        }
        if (base) {
            box.x = base.box.x;
            box.z = base.box.z;
        }
        const bottom = base?.deck ?? floor;
        if (blocked(box, space, { height: body.bounds.height, bottom, altitude: 1 })) {
            return;
        }
        return { body, x: box.x, z: box.z, bottom, base };
    }

    get control() {
        const player = this.player;
        if (!player || this.flight) {
            return;
        }
        if (player.held && loose(player.held)) {
            const target = this.aim();
            return {
                mode: this.choice,
                ready: !!target,
                restore: this.tower ? this.undo : undefined,
                base: target?.base?.item.name,
                choose: this.choose,
                release: this.release
            };
        }
        if (this.last && !player.held && !player.driver && !player.spectating) {
            return { undo: this.undo };
        }
    }
    get rolling() {
        const flight = this.flight;
        if (!flight || flight.mode !== 'Roll') {
            return;
        }
        const body = flight.aim.body;
        const distance = Math.hypot(body.box.x - flight.x, body.box.z - flight.z);
        const direction = Math.atan2(flight.x - flight.aim.x, flight.z - flight.aim.z);
        const radius = body.bounds.height / 2;
        return { id: body.item.id, radius, direction, angle: distance / radius };
    }

    get landing() {
        const target = this.aim();
        if (!target) {
            return;
        }
        const { body, x, z, bottom } = target;
        const { width, depth, height } = body.bounds;
        return { x, z, bottom, width, depth, height };
    }
    release = () => {
        const aim = this.aim();
        const player = this.player;
        if (!aim || !player) {
            return;
        }
        const { body } = aim;
        this.flight = {
            aim,
            mode: this.choice,
            start: this.session.tick,
            x: body.box.x,
            z: body.box.z,
            bottom: body.bottom
        };
        this.last = undefined;
        this.tower = undefined;
        player.releaseHeld();
        this.choice = 'Place';
    };

    undo = () => {
        const body = this.last;
        const player = this.player;
        const tower = this.tower;
        if (tower && player && player.held === tower[0].body) {
            const space = this.session.space();
            const outside = {
                ...space,
                objects: space.objects.filter((other) => !tower.some((part) => part.body === other))
            };
            for (const { body, origin } of tower) {
                const height = body.bounds.height;
                const bottom = origin.floor + origin.altitude + origin.placementHeight + body.bounds.y - height / 2;
                if (
                    (body !== player.held && !availableCargo(body, space)) ||
                    blocked(origin.box, outside, { height, bottom, altitude: 1 })
                ) {
                    player.hint('Clear space around the tower first.', this.session.tick);
                    return;
                }
            }
            player.cancelCarry();
            for (const { body, base, origin } of tower) {
                Object.assign(body, origin);
                this.falling.delete(body);
                if (base) {
                    this.stacked.set(body, base);
                }
            }
            this.tower = undefined;
            return;
        }
        if (
            !body || !player || player.held || player.driver || player.spectating ||
            !availableCargo(body, this.session.space())
        ) {
            return;
        }
        this.last = undefined;
        player.pickUp(body);
    };

    advance() {
        const player = this.player;
        if (this.tower && player?.held !== this.tower[0].body) {
            this.tower = undefined;
        }
        if (!this.flight && !this.stacked.size && !this.falling.size && !this.last) {
            return;
        }
        const space = this.session.space();
        if (player?.held && player.carryOrigin && !this.tower) {
            const held = player.held;
            const tower: TowerPart[] = [{ body: held, origin: player.carryOrigin, base: this.stacked.get(held) }];
            for (const [body, base] of this.stacked) {
                if (tower.some((part) => part.body === base)) {
                    const { box, floor, altitude, placementHeight } = body;
                    tower.push({ body, base, origin: { box, floor, altitude, placementHeight } });
                }
            }
            if (tower.length > 1) {
                this.tower = tower;
            }
        }
        if (this.last && (!availableCargo(this.last, space) || this.player?.held)) {
            this.last = undefined;
        }
        for (const [body, base] of this.stacked) {
            if (!availableCargo(body, space)) {
                this.stacked.delete(body);
            }
            else if (
                !availableCargo(base, space) || !overlaps(body.box, base.box) ||
                Math.abs(base.deck - body.bottom) > 1e-6
            ) {
                this.stacked.delete(body);
                this.falling.set(body, 0);
            }
        }
        for (const [body, velocity] of this.falling) {
            if (!availableCargo(body, space)) {
                this.falling.delete(body);
                continue;
            }
            const next = velocity + body.physics.gravity / 60;
            if (next <= 0 || !moveParcel(body, { ...body.box, bottom: body.bottom - next / 60 }, space)) {
                this.falling.delete(body);
                releaseParcel(body, space);
            }
            else {
                this.falling.set(body, next);
            }
        }
        const flight = this.flight;
        if (!flight) {
            return;
        }
        const { aim, start, mode, x, z, bottom } = flight;
        const body = aim.body;
        if (!availableCargo(body, space)) {
            this.flight = undefined;
            return;
        }
        const ticks = mode === 'Place' ? 12 : mode === 'Toss' ? 54 : 60;
        const time = Math.min(1, (this.session.tick - start) / ticks);
        const raising = mode === 'Place' && aim.bottom > bottom;
        const forward = raising ? Math.max(0, 2 * time - 1) : mode === 'Roll' ? time * (2 - time) : time;
        const lift = mode === 'Toss' ? body.physics.gravity * .5 * (ticks / 60) ** 2 * time * (1 - time) : 0;
        const drop = raising ? Math.min(1, 2 * time) : mode === 'Roll' ? Math.min(1, time * 5) : time;
        const next = {
            x: x + (aim.x - x) * forward,
            z: z + (aim.z - z) * forward,
            bottom: bottom + (aim.bottom - bottom) * drop + lift
        };
        if (!moveParcel(body, next, space) || time === 1) {
            this.flight = undefined;
            this.last = body;
            if (aim.base && time === 1 && Math.abs(aim.base.deck - body.bottom) < 1e-6) {
                this.stacked.set(body, aim.base);
            }
            releaseParcel(body, space);
        }
    }
}
