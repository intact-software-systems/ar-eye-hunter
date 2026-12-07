import { Box, Circle, Polygon, Vec2 } from 'planck';

import { DrawingWorld } from './drawing-world.js';

// The renderer reads each prop's actual fixtures, including the pan's open rim.
export class WorkshopProps extends DrawingWorld {
    constructor(strokes) {
        super(strokes);
        this.props = new Map();
    }

    prop(key, type, x, y) {
        const body = this.world.createBody({ type, position: Vec2(x, y), bullet: type === 'dynamic' });
        this.props.set(key, body);
        return body;
    }
}

export function block(body, x, y, width, height, color, density = 0, friction = 0.55) {
    return body.createFixture(Box(width / 2, height / 2, Vec2(x, y)), { density, friction, userData: color });
}

export function peg(body, x, y, radius, color, density = 0) {
    return body.createFixture(Circle(Vec2(x, y), radius), { density, friction: 0.55, userData: color });
}

export function cutout(body, points, color, density) {
    return body.createFixture(Polygon(points.map(([x, y]) => Vec2(x, y))), { density, friction: 0.55, userData: color });
}
