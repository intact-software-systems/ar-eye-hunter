import { overlaps } from '../../../world/geometry/footprint.ts';
import type { Participant } from '../../participant.ts';
import type { PlayObject } from '../../play-object.ts';
import { blocked, type PlaySpace } from '../play-space.ts';
import { availableCargo } from '../sweep.ts';
import { moveParcel, releaseParcel } from '../transport-motion.ts';

interface TowerPart {
    readonly body: PlayObject;
    readonly base?: PlayObject;
    readonly origin: Pick<PlayObject, 'box' | 'floor' | 'altitude' | 'placementHeight'>;
}

export class ToyTower {
    private tower?: TowerPart[];
    private readonly falling = new Map<PlayObject, number>();
    private readonly stacked = new Map<PlayObject, PlayObject>();

    get active() {
        return !!(this.stacked.size || this.falling.size || this.tower);
    }

    get canRestore() {
        return !!this.tower;
    }

    stack(body: PlayObject, base: PlayObject) {
        this.stacked.set(body, base);
    }

    forget() {
        this.tower = undefined;
    }

    restore(player: Participant, space: PlaySpace, tick: number) {
        const tower = this.tower;
        if (!tower || player.held !== tower[0].body) {
            return;
        }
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
                player.hint('Clear space around the tower first.', tick);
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
    }

    advance(player: Participant | undefined, space: PlaySpace) {
        if (this.tower && player?.held !== this.tower[0].body) {
            this.forget();
        }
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
    }
}
