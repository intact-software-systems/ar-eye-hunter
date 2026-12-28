import type { GroundPoint } from '../../world/fjord-world.ts';
import type { PlayObject } from '../play-object.ts';
import { verticalFovDegrees } from '../visibility.ts';
import { collisionStride } from './collision.ts';
import type { PlaySpace } from './play-space.ts';
import { availableCargo } from './sweep.ts';
import { moveParcel } from './transport-motion.ts';

export type FactoryAction = 'Link factory' | 'Send cart';
export interface FactoryControl {
    readonly status: string;
    readonly action?: FactoryAction;
}

type Stage = 'Sorting' | 'Loading' | 'Cart full' | 'Delivering' | 'Returning' | 'Feeding';

interface Shipment {
    readonly shell: PlayObject;
    readonly size: 'Small' | 'Large';
    readonly lane: number;
    stage: Stage;
}

function approach(from: number, to: number) {
    return Math.abs(to - from) <= collisionStride ? to : from + Math.sign(to - from) * collisionStride;
}

function slide(body: PlayObject, target: GroundPoint, space: PlaySpace) {
    return moveParcel(body, {
        x: approach(body.box.x, target.x),
        z: approach(body.box.z, target.z),
        bottom: body.bottom
    }, space);
}

export function shellFactory(objects: ReadonlyMap<string, PlayObject>) {
    const feeder = objects.get('shell-feeder');
    const sorter = objects.get('shell-sorter');
    const cart = objects.get('shell-cart');
    const track = objects.get('shell-track');
    const bend = objects.get('shell-bend');
    if (!feeder || !sorter || !cart || !track || !bend) {
        return;
    }
    return new ShellFactory({ feeder, sorter, cart, track, bend });
}

interface Stations {
    readonly feeder: PlayObject;
    readonly sorter: PlayObject;
    readonly cart: PlayObject;
    readonly track: PlayObject;
    readonly bend: PlayObject;
}

export class ShellFactory {
    private linked = false;
    private watching = false;
    private jammed = false;
    private load?: Shipment;
    private readonly stations: Stations;

    constructor(stations: Stations) {
        this.stations = stations;
    }

    nearby(player?: GroundPoint) {
        const { box } = this.stations.sorter;
        return player && Math.hypot(player.x - box.x, player.z - box.z) < 8 ? this.control : undefined;
    }

    get directions() {
        if (!this.linked || this.jammed) {
            return;
        }
        const { feeder, sorter, track, bend } = this.stations;
        return new Map([
            [feeder.item.id, Math.sign(sorter.box.x - feeder.box.x)],
            [track.item.id, Math.sign(bend.box.x - track.box.x)]
        ]);
    }

    get control(): FactoryControl {
        if (!this.linked) {
            return { status: 'Feeder → Size sensor → Cart', action: 'Link factory' };
        }
        if (this.jammed) {
            return { status: 'Jam · Clear the track to resume' };
        }
        if (!this.load) {
            return { status: 'Feeding' };
        }
        const { size, stage } = this.load;
        return { status: size + ' · ' + stage, action: stage === 'Cart full' ? 'Send cart' : undefined };
    }

    use(action: FactoryAction) {
        if (action !== this.control.action) {
            return;
        }
        this.watching = true;
        if (action === 'Link factory') {
            this.linked = true;
        }
        else if (this.load) {
            this.load.stage = 'Delivering';
        }
    }

    camera(aspect: number, freeView: boolean) {
        if (freeView) {
            this.watching = false;
        }
        if (!this.watching) {
            return;
        }
        const { feeder, sorter, cart, track } = this.stations;
        const left = feeder.box.x - feeder.box.width / 2;
        const right = cart.box.x + cart.box.width / 2;
        const back = sorter.box.z - sorter.box.depth / 2;
        const front = track.box.z + track.box.depth / 2;
        const tangent = Math.tan(verticalFovDegrees * Math.PI / 360);
        const pitch = -.75;
        const span = Math.max((right - left) / Math.max(.25, aspect) / .94, (front - back + 1) / .62);
        const distance = span / (2 * tangent) + (front - back) / 2;
        return {
            x: (left + right) / 2,
            z: (back + front) / 2 + distance * Math.cos(pitch),
            y: sorter.deck - distance * Math.sin(pitch),
            pitch,
            yaw: 0
        };
    }

    detect(source: PlayObject, shell: PlayObject) {
        if (source !== this.stations.sorter || this.load) {
            return;
        }
        const small = shell.box.width <= .6;
        this.load = {
            shell,
            size: small ? 'Small' : 'Large',
            lane: source.box.z + (small ? -.5 : .5),
            stage: 'Sorting'
        };
    }

    holds(body: PlayObject) {
        return this.load?.shell === body;
    }

    advance(space: PlaySpace) {
        if (!this.linked || !this.load || this.load.stage === 'Cart full') {
            return;
        }
        const { feeder, cart } = this.stations;
        const busy = feeder.animations.has('belt') && this.load.stage !== 'Feeding';
        this.jammed = busy || !availableCargo(this.load.shell, { ...space, factory: undefined }) ||
            !availableCargo(cart, space) ||
            !this.move(this.load, space);
    }

    private move(load: Shipment, space: PlaySpace) {
        const { sorter, cart, track, bend } = this.stations;
        const { shell, lane } = load;
        switch (load.stage) {
            case 'Sorting':
                if (
                    !slide(cart, { x: cart.box.x, z: lane }, space) ||
                    !slide(shell, { x: sorter.box.x, z: lane }, space)
                ) {
                    return false;
                }
                if (shell.box.x === sorter.box.x && shell.box.z === lane && cart.box.z === lane) {
                    load.stage = 'Loading';
                }
                break;
            case 'Loading':
                if (!slide(shell, cart.box, space)) {
                    return false;
                }
                if (shell.box.x === cart.box.x) {
                    load.stage = 'Cart full';
                }
                break;
            case 'Delivering': {
                const previous = cart.box;
                if (!slide(cart, { x: cart.box.x, z: track.box.z }, space)) {
                    return false;
                }
                if (!slide(shell, cart.box, space)) {
                    cart.box = previous;
                    return false;
                }
                if (cart.box.z === track.box.z) {
                    load.stage = 'Returning';
                }
                break;
            }
            case 'Returning': {
                // Align leading edges so narrow and wide shells travel the same distance on every lap.
                const target = bend.box.x + (bend.box.width - shell.box.width) / 2 - .2;
                if (!slide(shell, { x: target, z: track.box.z }, space)) {
                    return false;
                }
                if (shell.box.x === target) {
                    load.stage = 'Feeding';
                }
                break;
            }
            case 'Feeding':
                if (!slide(shell, { x: shell.box.x, z: sorter.box.z }, space)) {
                    return false;
                }
                if (shell.box.z === sorter.box.z) {
                    this.load = undefined;
                }
                break;
        }
        return true;
    }
}
