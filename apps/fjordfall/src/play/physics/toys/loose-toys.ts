import type { PlayObject } from '../../play-object.ts';
import type { SimulationState } from '../../session/simulation-state.ts';
import { availableCargo } from '../sweep.ts';
import { moveParcel, releaseParcel } from '../transport-motion.ts';
import {
    aimToy,
    loose,
    type Aim
} from './aim-toy.ts';
import { ToyTower } from './toy-tower.ts';

export const toyMoves = ['Place', 'Roll', 'Toss'] as const;
type Move = typeof toyMoves[number];

interface Flight {
    readonly aim: Aim;
    readonly start: number;
    readonly mode: Move;
    readonly x: number;
    readonly z: number;
    readonly bottom: number;
}

export class LooseToys {
    private readonly session: SimulationState;
    private choice: Move = 'Place';
    private flight?: Flight;
    private last?: PlayObject;
    private readonly tower = new ToyTower();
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

    private aim() {
        const player = this.player;
        if (player?.held && !this.flight) {
            return aimToy(player, this.session.space(), this.choice);
        }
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
                restore: this.tower.canRestore ? this.undo : undefined,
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
        this.tower.forget();
        player.releaseHeld();
        this.choice = 'Place';
    };

    undo = () => {
        const body = this.last;
        const player = this.player;
        if (player?.held && this.tower.canRestore) {
            this.tower.restore(player, this.session.space(), this.session.tick);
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
        if (!this.flight && !this.tower.active && !this.last) {
            return;
        }
        const space = this.session.space();
        this.tower.advance(player, space);
        if (this.last && (!availableCargo(this.last, space) || this.player?.held)) {
            this.last = undefined;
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
                this.tower.stack(body, aim.base);
            }
            releaseParcel(body, space);
        }
    }
}
