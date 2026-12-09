import {
    Box,
    Circle,
    Polygon,
    Vec2
} from 'planck';
import type {
    Body,
    Fixture
} from 'planck';

/** A rectangle centred on (x, y) in the prop body's frame; the colour travels as fixture user data. */
export interface BlockFixture {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly color: string;
    readonly density: number;
    readonly friction: number;
}

export interface PegFixture {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly color: string;
    readonly density: number;
}

export interface CutoutFixture {
    readonly points: readonly (readonly [x: number, y: number])[];
    readonly color: string;
    readonly density: number;
}

export const PROP_FRICTION = 0.55;

export function createBlockFixture(body: Body, block: BlockFixture): Fixture {
    return body.createFixture(Box(block.width / 2, block.height / 2, Vec2(block.x, block.y)), {
        density: block.density,
        friction: block.friction,
        userData: block.color
    });
}

export function createPegFixture(body: Body, peg: PegFixture): Fixture {
    return body.createFixture(Circle(Vec2(peg.x, peg.y), peg.radius), {
        density: peg.density,
        friction: PROP_FRICTION,
        userData: peg.color
    });
}

export function createCutoutFixture(body: Body, cutout: CutoutFixture): Fixture {
    return body.createFixture(Polygon(cutout.points.map(([x, y]) => Vec2(x, y))), {
        density: cutout.density,
        friction: PROP_FRICTION,
        userData: cutout.color
    });
}
