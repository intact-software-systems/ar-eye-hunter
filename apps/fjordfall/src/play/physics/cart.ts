import { supportAt } from '../../terrain/voxel-world.ts';
import type { GroundPoint, WheelPair } from '../../world/fjord-world.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { blocked, type PlaySpace } from './play-space.ts';

export const axleDistance = 1.25;
export const halfAxle = .66;

export interface CartPose {
    readonly arm: number;
    readonly hitchHeight: number;
    readonly yaw: number;
    readonly steer: number;
    readonly left: number;
    readonly right: number;
    readonly roll: number;
    readonly tipped: boolean;
    readonly tilt: number;
    readonly rotation: number;
}

function behind(origin: GroundPoint, yaw: number, length: number) {
    return { x: origin.x + Math.sin(yaw) * length, z: origin.z + Math.cos(yaw) * length };
}

export function attachCart(driver: PlayObject, space: PlaySpace) {
    const springs = driver.item.travelDesign?.wheels?.springs;
    if (!springs || !space.inventions || driver.flying || !driver.item.abilities?.enabled.includes('Drive')) {
        driver.cart = undefined;
        return;
    }
    if (!driver.cart) {
        const cart = new Cart(driver, springs);
        if (cart.clear(driver.box, space)) {
            driver.cart = cart;
        }
    }
}

export class Cart {
    readonly reach: number;
    pose: CartPose;
    private readonly driver: PlayObject;
    private readonly soft: boolean;
    private axle: GroundPoint;
    private left: number;
    private right: number;
    private velocity = 0;
    constructor(driver: PlayObject, springs: NonNullable<WheelPair['springs']>) {
        this.driver = driver;
        this.soft = springs === 'Soft';
        const box = driver.box;
        const arm = (driver.item.forward % 2 ? box.width : box.depth) / 2 * .92;
        this.reach = arm + 2.25;
        this.left = this.right = driver.floor;
        this.axle = behind(box, driver.driveYaw(box.yaw), arm + axleDistance);
        this.pose = {
            arm,
            hitchHeight: Math.min(.28, driver.bounds.height * .5),
            yaw: 0,
            steer: 0,
            left: 0,
            right: 0,
            roll: 0,
            tipped: false,
            tilt: 0,
            rotation: 0
        };
    }
    private sample(box: Footprint, space: PlaySpace) {
        const heading = this.driver.driveYaw(box.yaw);
        const hitch = behind(box, heading, this.pose.arm);
        const delta = Math.atan2(this.axle.x - hitch.x, this.axle.z - hitch.z) - heading;
        const yaw = Math.max(-.5, Math.min(.5, Math.atan2(Math.sin(delta), Math.cos(delta))));
        const direction = heading + yaw;
        const axle = behind(hitch, direction, axleDistance);
        function ground(side: number, feet: number) {
            const point = behind(axle, direction + Math.PI / 2, side);
            return space.terrain ? supportAt({ world: space.terrain, point, feet }) : 0;
        }
        const left = ground(-halfAxle, this.left);
        const right = ground(halfAxle, this.right);
        if (left === undefined || right === undefined || Math.abs(right - left) > 1) {
            return;
        }
        return { hitch, axle, left, right, yaw, direction };
    }
    clear(box: Footprint, space: PlaySpace) {
        const sample = this.sample(box, space);
        if (!sample) {
            return false;
        }
        const { hitch, left, right, direction } = sample;
        const depth = axleDistance + .65;
        const bounds = { ...behind(hitch, direction, depth / 2), yaw: direction, depth, width: 1.8 };
        return !blocked(bounds, space, {
            altitude: 0,
            bottom: Math.min(left, right),
            height: 2 + Math.abs(right - left)
        });
    }
    advance(from: Footprint, space: PlaySpace, seconds: number) {
        const box = this.driver.box;
        const sample = this.sample(box, space);
        if (!sample) {
            return;
        }
        const { axle, left, right, yaw } = sample;
        const speed = Math.hypot(box.x - from.x, box.z - from.z) / seconds;
        const change = right - left - (this.right - this.left);
        const angle = Math.atan2(right - left, 2 * halfAxle);
        const target = angle * (this.soft ? .25 : .8);
        this.velocity += ((target - this.pose.roll) * 145 - 19 * this.velocity) * seconds;
        const roll = this.pose.roll + this.velocity * seconds;
        const shock = Math.abs(change) * speed * (this.soft ? .18 : 1);
        const entering = change !== 0 && right !== left && !this.pose.tipped;
        const tipped = entering && shock > 3.5;
        const steer = Math.max(-.4, Math.min(.4, (box.yaw - from.yaw) * .25 / seconds));
        this.pose = {
            arm: this.pose.arm,
            hitchHeight: this.pose.hitchHeight,
            yaw,
            steer,
            left: left - this.driver.elevation,
            right: right - this.driver.elevation,
            roll,
            tipped: this.pose.tipped || tipped,
            tilt: tipped ? Math.sign(angle) : this.pose.tilt,
            rotation: this.pose.rotation + Math.hypot(axle.x - this.axle.x, axle.z - this.axle.z) / .25
        };
        this.axle = axle;
        this.left = left;
        this.right = right;
        if (tipped) {
            return 'Load tipped · ' + (right > left ? 'Right' : 'Left') + ' wheel hit the bump. Try soft springs.';
        }
        if (entering && this.soft) {
            return 'Soft springs held the load';
        }
    }
}
