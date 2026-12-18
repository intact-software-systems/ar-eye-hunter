import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from '../session/simulation-state.ts';
import type { PlayInput } from '../solo-play.ts';
import { verticalFovDegrees } from '../visibility.ts';
import { gateLift } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import { rotateOffset } from './transport-contact.ts';
import { moveParcel, releaseParcel } from './transport-motion.ts';

export type RopeAction = 'Thread rope' | 'Pull rope' | 'Raise gate' | 'Lower gate' | 'Detach';
type Tension = 'Slack' | 'Taut' | 'Raising' | 'Lowering' | 'Upper limit' | 'Lower limit' | 'Blocked';

export interface PulleyControl {
    readonly action?: RopeAction;
    readonly status?: Tension;
    readonly metres?: string;
}

interface Rig {
    readonly source: PlayObject;
    readonly gate: PlayObject;
    readonly rest: number;
    status: Tension;
    watching?: boolean;
}

function stationary(body: PlayObject) {
    const { item } = body;
    return !item.cargo && !item.behavior && !item.swim && !item.abilities?.enabled.length &&
        !body.heldBy && !body.carrier && !body.open && !body.broken && !body.settling && !body.routine;
}

export class Pulley {
    private rig?: Rig;
    private readonly session: SimulationState;

    constructor(session: SimulationState) {
        this.session = session;
    }

    private connection(): Rig | undefined {
        const session = this.session;
        const source = session.players.get('solo')?.promptTarget;
        if (
            !source || session.access || session.game || session.previewId || session.challenge || !stationary(source)
        ) {
            return;
        }
        for (const rule of source.item.rules) {
            if (rule.trigger !== 'Interact') {
                continue;
            }
            for (const action of rule.actions) {
                if (action.kind !== 'Open') {
                    continue;
                }
                const gate = session.byId.get(action.target);
                if (
                    gate && gate !== source && !gate.placementHeight && stationary(gate) &&
                    availableCargo(gate, session.space())
                ) {
                    return { source, gate, rest: gate.bottom, status: 'Slack', watching: true };
                }
            }
        }
    }

    get control(): PulleyControl | undefined {
        if (!this.rig) {
            return this.connection() ? { action: 'Thread rope' } : undefined;
        }
        const { gate, rest, status } = this.rig;
        const action = status === 'Slack'
            ? 'Pull rope'
            : status === 'Lower limit' || status === 'Taut'
            ? 'Raise gate'
            : status === 'Upper limit' || status === 'Blocked'
            ? 'Lower gate'
            : undefined;
        return { action, status, metres: (gate.bottom - rest).toFixed(1) };
    }

    holds(gate: PlayObject) {
        return this.rig?.gate === gate;
    }

    use(action: RopeAction) {
        if (action === 'Thread rope') {
            this.rig ??= this.connection();
            return;
        }
        if (!this.rig) {
            return;
        }
        if (action === 'Detach') {
            const { gate } = this.rig;
            this.rig = undefined;
            if (stationary(gate)) {
                releaseParcel(gate, this.session.space());
            }
            return;
        }
        if (action === this.control?.action) {
            this.rig.status = action === 'Pull rope' ? 'Taut' : action === 'Raise gate' ? 'Raising' : 'Lowering';
        }
    }

    advance() {
        if (!this.rig) {
            return;
        }
        const { source, gate, rest, status } = this.rig;
        if (!stationary(source) || !stationary(gate)) {
            this.use('Detach');
            return;
        }
        if (status !== 'Raising' && status !== 'Lowering') {
            return;
        }
        const up = status === 'Raising';
        const limit = up ? rest + gateLift : rest;
        const bottom = up ? Math.min(limit, gate.bottom + .06) : Math.max(limit, gate.bottom - .06);
        if (!moveParcel(gate, { ...gate.box, bottom }, this.session.space())) {
            this.rig.status = 'Blocked';
        }
        else if (bottom === limit) {
            this.rig.status = up ? 'Upper limit' : 'Lower limit';
        }
    }

    camera(input: PlayInput, freeView: boolean) {
        if (!this.rig?.watching) {
            return;
        }
        if (
            freeView || input.move || input.strafe || input.turn || input.lookX || input.lookY || input.camera ||
            input.lift
        ) {
            this.rig.watching = false;
            return;
        }
        const { source, gate, rest } = this.rig;
        const dx = source.box.x - gate.box.x, dz = source.box.z - gate.box.z;
        const yaw = Math.atan2(dx, dz) + .55;
        const base = Math.min(source.elevation, rest);
        const height = Math.max(source.deck, rest + gate.bounds.height + gateLift + .6) - base;
        const span = Math.hypot(dx, dz) + Math.max(gate.box.width, gate.box.depth, source.box.width, source.box.depth);
        const pitch = -.29;
        const tangent = Math.tan(verticalFovDegrees * Math.PI / 360);
        const distance = Math.max(height / .62, span / Math.max(.2, input.aspect) / .8) / (2 * tangent) + span / 2;
        const reach = distance * Math.cos(pitch);
        return {
            x: gate.box.x + dx / 2 + Math.sin(yaw) * reach,
            z: gate.box.z + dz / 2 + Math.cos(yaw) * reach,
            y: base + height * .54 - Math.sin(pitch) * distance,
            yaw,
            pitch
        };
    }

    get pose() {
        if (!this.rig) {
            return;
        }
        const { source, gate, status, rest } = this.rig;
        const offset = rotateOffset(-source.box.yaw, gate.box.x - source.box.x, gate.box.z - source.box.z);
        return {
            id: source.item.id,
            ...offset,
            mount: source.deck - source.elevation,
            top: gate.deck - source.elevation,
            raised: gate.bottom - rest,
            slack: status === 'Slack'
        };
    }
}
