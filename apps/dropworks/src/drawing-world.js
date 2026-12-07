import { Box, Circle, Vec2, World } from 'planck';

export const fixedStep = 1 / 120;
export const boardSize = { width: 16, height: 9, strokeRadius: 0.085 };

// Keep corners and endpoints, including the open ends of a hook. Sampling a
// slow stroke more often must not turn the same length of ink into more mass.
export function simplifyStroke(points, tolerance = 0.025) {
    if (points.length < 3) {
        return points.slice();
    }
    const start = points[0];
    const end = points.at(-1);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    let split = 0;
    let largest = tolerance * tolerance;
    for (let i = 1; i < points.length - 1; i++) {
        const point = points[i];
        const projection = lengthSquared ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared : 0;
        const fraction = Math.max(0, Math.min(1, projection));
        const distance = (point.x - start.x - fraction * dx) ** 2 + (point.y - start.y - fraction * dy) ** 2;
        if (distance > largest) {
            largest = distance;
            split = i;
        }
    }
    if (!split) {
        return [start, end];
    }
    return simplifyStroke(points.slice(0, split + 1), tolerance).slice(0, -1)
        .concat(simplifyStroke(points.slice(split), tolerance));
}

export class DrawingWorld {
    constructor(strokes) {
        this.world = new World(Vec2(0, -9.8));
        this.elapsed = 0;
        this.result = '';
        this.anchor = this.world.createBody();
        this.anchor.createFixture(Box(10, 0.2, Vec2(8, -0.2)), { friction: 0.65 });
        this.ink = strokes.map(stroke => this.createInk(stroke.points));
    }

    createInk(points) {
        const origin = points[0];
        const body = this.world.createDynamicBody({ position: Vec2(origin), bullet: true, angularDamping: 0.09 });
        const radius = boardSize.strokeRadius;
        const vertices = new Set();
        const segments = new Map();
        let previousKey;
        let densityChanged = false;
        for (let i = 0; i < points.length; i++) {
            const point = points[i];
            const local = Vec2(point.x - origin.x, point.y - origin.y);
            const key = point.x + ',' + point.y;
            if (!vertices.has(key)) {
                body.createFixture(Circle(local, radius), { density: points.length === 1 ? 3 : 0, friction: 0.7 });
                vertices.add(key);
            }
            if (i === 0) {
                previousKey = key;
                continue;
            }
            const previous = points[i - 1];
            const dx = point.x - previous.x;
            const dy = point.y - previous.y;
            const length = Math.hypot(dx, dy);
            if (length > 0.001) {
                const segment = previousKey < key ? previousKey + '/' + key : key + '/' + previousKey;
                const existing = segments.get(segment);
                if (existing) {
                    // Retracing loads the same piece of ink. One contact surface
                    // carries the combined mass, including a pass in reverse.
                    existing.setDensity(existing.getDensity() + 3);
                    densityChanged = true;
                } else {
                    const middle = Vec2(local.x - dx / 2, local.y - dy / 2);
                    const fixture = body.createFixture(Box(length / 2, radius, middle, Math.atan2(dy, dx)),
                        { density: 3, friction: 0.7, restitution: 0.06 });
                    segments.set(segment, fixture);
                }
            }
            previousKey = key;
        }
        if (densityChanged) body.resetMassData();
        return body;
    }

}
