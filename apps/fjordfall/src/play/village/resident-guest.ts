import { controlsMotion } from '../../abilities/ability.ts';
import {
    AREA,
    BLOCK_SIZE,
    computeSize,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { SELF } from '../../rules/object-rule.ts';
import { residentFor } from '../../terrain/residents.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import type { PlayObject } from '../play-object.ts';
import type { SoloFrame } from '../solo-play.ts';
import { seatFits } from './village-use.ts';

export interface ResidentGuest {
    readonly id: string;
    readonly kind: 'sit' | 'cafe' | 'pass' | 'ride';
    readonly start: number;
    readonly deck: number;
    readonly width: number;
    readonly depth: number;
}

export interface GuestLanding {
    readonly x: number;
    readonly z: number;
    readonly drop: number;
    readonly scale: number;
}

export class ResidentInvitation {
    private readonly eligible: boolean;
    private target?: string;
    private start?: number;
    private activity?: ResidentGuest['kind'];

    constructor(world: FjordWorld) {
        this.eligible = !world.game && !!residentFor(world.terrain);
    }

    get invitedTo() {
        return this.target;
    }

    invite(id: string | undefined) {
        this.target = this.eligible ? id : undefined;
        this.activity = undefined;
        this.start = undefined;
    }

    show(frame: SoloFrame, objects: ReadonlyMap<string, PlayObject>): SoloFrame {
        const id = this.target;
        if (!id) {
            return frame;
        }
        const body = objects.get(id);
        const kind = this.activity ??= body && resolveGuestActivity(body.item);
        if (!body || body.broken || !kind) {
            this.invite(undefined);
            return frame;
        }
        if (body.heldBy || body.grip || (kind === 'pass' && !body.open) || (kind === 'ride' && frame.occupied !== id)) {
            this.start = undefined;
            return frame;
        }
        const { width, depth } = body.box;
        const deck = kind === 'pass' || kind === 'cafe' ? body.baseElevation : body.deck;
        const start = this.start ??= frame.tick;
        return { ...frame, guest: { id, kind, start, width, depth, deck } };
    }
}

export function resolveGuestActivity(item: WorldObject): ResidentGuest['kind'] | undefined {
    if (item.villageUse === 'None') {
        return;
    }
    if (item.villageUse === 'Café' && !item.height && item.solid && !item.behavior) {
        return 'cafe';
    }
    if (item.villageUse === 'Seat') {
        return seatFits(item, .45) ? 'sit' : undefined;
    }
    if (item.villagePart === 'Seat') {
        return 'sit';
    }
    if (item.villagePart === 'Door' && item.abilities?.enabled.includes('Open and close')) {
        return 'pass';
    }
    if (item.abilities?.rideable) {
        return computeGuestLanding(item, 'ride') ? 'ride' : undefined;
    }
    if (
        item.abilities?.enabled.some(controlsMotion) ||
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

// A standing rider occupies the centre. Check both sides of the deck for
// painted support before offering a passenger spot in the invitation menu.
export function computeGuestLanding(item: WorldObject, kind: ResidentGuest['kind']): GuestLanding | undefined {
    const volume = computeVolume(item.sketch);
    const unit = BLOCK_SIZE * (item.scale ?? 1);
    const { width, depth } = computeSize(volume, item.scale);
    const span = Math.max(width, depth);
    if (kind === 'cafe') {
        return { x: 0, z: -depth / 2 - .5, drop: 0, scale: .72 };
    }
    const ride = kind === 'ride';
    const besidePlayer = ride && item.abilities?.rideable;
    let scale = Math.min(.84, depth * .91);
    if (besidePlayer) {
        scale = Math.min(.72, Math.max(.35, (span - .64) / 3));
    }
    else if (ride) {
        scale = Math.min(.78, Math.max(.35, span * .49));
    }
    const offset = .34 + .78 * scale;
    if (besidePlayer && offset >= span / 2) {
        return;
    }
    const front = ride ? 0 : depth * .16;
    for (const side of besidePlayer ? [offset, -offset] : [0]) {
        const alongWidth = width >= depth;
        const x = alongWidth ? side : 0;
        const z = front + side - x;
        const column = Math.round((volume.minX + volume.maxX) / 2 + x / unit);
        const slice = Math.round((volume.minZ + volume.maxZ) / 2 + z / unit);
        for (let row = volume.minRow; row <= volume.maxRow; row++) {
            const block = slice * AREA + row * GRID_SIZE + column;
            if (volume.cells[block] && !item.parts?.some((part) => part.hidden && part.blocks.includes(block))) {
                return { x, z, drop: (row - volume.minRow) * unit, scale };
            }
        }
    }
    return besidePlayer ? undefined : { x: 0, z: front, drop: 0, scale };
}
