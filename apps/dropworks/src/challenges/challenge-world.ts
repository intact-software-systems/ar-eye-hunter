import {
    Box,
    Circle,
    Vec2,
    World
} from 'planck';
import type {
    Body,
    BodyType,
    Fixture
} from 'planck';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { BOARD_SIZE } from '../drawing/ink.ts';
import type {
    BoardPoint,
    BoardStroke
} from '../drawing/ink.ts';

export type BodyPose = readonly [x: number, y: number, angle: number, active: boolean];

/** One frame of a running challenge, as the host streams it and the room stores its final pose. */
export interface WorldMotion {
    readonly props: Readonly<Record<string, BodyPose>>;
    readonly ink: readonly BodyPose[];
}

export interface ChallengeProp {
    readonly name: string;
    readonly type: BodyType;
    readonly x: number;
    readonly y: number;
}

export const FIXED_STEP = 1 / 120;

interface InkBody {
    readonly body: Body;
    readonly origin: BoardPoint;
    readonly vertices: Set<string>;
    readonly segments: Map<string, Fixture>;
}

const INK_DENSITY = 3;
const INK_FRICTION = 0.7;
const MIN_SEGMENT_LENGTH = 0.001;

export abstract class ChallengeWorld {
    readonly world: World;
    readonly anchor: Body;
    readonly ink: readonly Body[];
    /** The renderer reads each prop's actual fixtures, including the pan's open rim. */
    readonly props = new Map<string, Body>();
    elapsed = 0;
    result = '';

    constructor(strokes: readonly BoardStroke[]) {
        this.world = new World(Vec2(0, -9.8));
        this.anchor = this.world.createBody();
        this.anchor.createFixture(Box(10, 0.2, Vec2(8, -0.2)), { friction: 0.65 });
        this.ink = strokes.map((stroke) => createInkBody(this.world, stroke.points));
    }

    abstract step(): void;

    protected createProp(prop: ChallengeProp): Body {
        const body = this.world.createBody({
            type: prop.type,
            position: Vec2(prop.x, prop.y),
            bullet: prop.type === 'dynamic'
        });
        this.props.set(prop.name, body);
        return body;
    }
}

export function toWorldMotion(world: ChallengeWorld): WorldMotion {
    return {
        props: Object.fromEntries(Array.from(world.props, ([name, body]) => [name, toBodyPose(body)])),
        ink: world.ink.map((body) => toBodyPose(body))
    };
}

/** Checks a motion frame decoded from a peer or a stored checkpoint. */
export function isWorldMotion(value: unknown): value is WorldMotion {
    return isApiJsonObject(value) && isApiJsonObject(value.props) && Array.isArray(value.ink) &&
        [...Object.values(value.props), ...value.ink].every(isBodyPose);
}

function isBodyPose(value: unknown): value is BodyPose {
    return Array.isArray(value) && value.length === 4 && value.slice(0, 3).every(Number.isFinite) &&
        typeof value[3] === 'boolean';
}

function toBodyPose(body: Body): BodyPose {
    const at = body.getPosition();
    return [at.x, at.y, body.getAngle(), body.isActive()];
}

function createInkBody(world: World, points: readonly BoardPoint[]): Body {
    const origin = points[0];
    const ink: InkBody = {
        body: world.createDynamicBody({ position: Vec2(origin), bullet: true, angularDamping: 0.09 }),
        origin,
        vertices: new Set(),
        segments: new Map()
    };
    for (const [index, point] of points.entries()) {
        createInkVertex(ink, point, points.length === 1 ? INK_DENSITY : 0);
        if (index > 0) {
            createInkSegment(ink, points[index - 1], point);
        }
    }
    const retraced = Array.from(ink.segments.values()).some((fixture) => fixture.getDensity() > INK_DENSITY);
    if (retraced) {
        ink.body.resetMassData();
    }
    return ink.body;
}

function createInkVertex(ink: InkBody, point: BoardPoint, density: number): void {
    const key = toInkVertexKey(point);
    if (ink.vertices.has(key)) {
        return;
    }
    ink.body.createFixture(Circle(toInkLocal(ink, point), BOARD_SIZE.strokeRadius), {
        density,
        friction: INK_FRICTION
    });
    ink.vertices.add(key);
}

function createInkSegment(ink: InkBody, previous: BoardPoint, point: BoardPoint): void {
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    const length = Math.hypot(dx, dy);
    if (length <= MIN_SEGMENT_LENGTH) {
        return;
    }
    const previousKey = toInkVertexKey(previous);
    const key = toInkVertexKey(point);
    const segmentKey = previousKey < key ? previousKey + '/' + key : key + '/' + previousKey;
    const retraced = ink.segments.get(segmentKey);
    if (retraced !== undefined) {
        // Retracing loads the same piece of ink. One contact surface
        // carries the combined mass, including a pass in reverse.
        retraced.setDensity(retraced.getDensity() + INK_DENSITY);
        return;
    }
    const local = toInkLocal(ink, point);
    const middle = Vec2(local.x - dx / 2, local.y - dy / 2);
    const segment = Box(length / 2, BOARD_SIZE.strokeRadius, middle, Math.atan2(dy, dx));
    ink.segments.set(
        segmentKey,
        ink.body.createFixture(segment, { density: INK_DENSITY, friction: INK_FRICTION, restitution: 0.06 })
    );
}

function toInkVertexKey(point: BoardPoint): string {
    return point.x + ',' + point.y;
}

function toInkLocal(ink: InkBody, point: BoardPoint): BoardPoint {
    return { x: point.x - ink.origin.x, y: point.y - ink.origin.y };
}
