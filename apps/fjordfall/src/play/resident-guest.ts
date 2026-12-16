import { controlsMotion } from '../abilities/ability.ts';
import { SELF } from '../rules/object-rule.ts';
import { residentFor } from '../terrain/residents.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { PlayObject } from './play-space.ts';
import type { SoloFrame } from './solo-play.ts';

export interface ResidentGuest {
    readonly id: string;
    readonly kind: 'sit' | 'pass' | 'ride';
    readonly start: number;
    readonly deck: number;
    readonly width: number;
    readonly depth: number;
}

export class ResidentInvitation {
    private readonly eligible: boolean;
    private target?: string;
    private start?: number;

    constructor(world: FjordWorld) {
        this.eligible = !world.game && !!residentFor(world.terrain);
    }

    get invitedTo() {
        return this.target;
    }

    invite(id: string | undefined) {
        this.target = this.eligible ? id : undefined;
        this.start = undefined;
    }

    show(frame: SoloFrame, objects: ReadonlyMap<string, PlayObject>): SoloFrame {
        const id = this.target;
        if (!id) {
            return frame;
        }
        const body = objects.get(id);
        const kind = body && resolveGuestActivity(body.item);
        if (!body || body.broken || !kind) {
            this.invite(undefined);
            return frame;
        }
        if (body.heldBy || body.grip || (kind === 'pass' && !body.open) || (kind === 'ride' && frame.occupied !== id)) {
            this.start = undefined;
            return frame;
        }
        const { width, depth } = body.box;
        const deck = kind === 'pass' ? body.baseElevation : body.deck;
        const start = this.start ??= frame.tick;
        return { ...frame, guest: { id, kind, start, width, depth, deck } };
    }
}

export function resolveGuestActivity(item: WorldObject): ResidentGuest['kind'] | undefined {
    if (item.villagePart === 'Seat') {
        return 'sit';
    }
    if (item.villagePart === 'Door' && item.abilities?.enabled.includes('Open and close')) {
        return 'pass';
    }
    if (
        item.abilities?.rideable || item.abilities?.enabled.some(controlsMotion) ||
        item.rules.some((rule) =>
            rule.trigger === 'Interact' &&
            rule.actions.some((action) =>
                action.kind === 'Drive' && (action.target === SELF || action.target === item.id)
            )
        )
    ) {
        return 'ride';
    }
}
