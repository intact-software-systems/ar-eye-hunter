import {
    Box,
    Circle,
    Polygon,
    PrismaticJoint,
    RevoluteJoint,
    Vec2
} from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import {
    ChallengeWorld,
    FIXED_STEP
} from './challenge-world.ts';

export const DRAWBRIDGE = {
    pivot: { x: 5.2, y: 3.45 },
    shortArm: 2.65,
    longArm: 5.55,
    deckHalfHeight: 0.14,
    peg: { x: -2.45, y: 0.32, radius: 0.22 },
    boatStart: { x: 14.55, y: 2.15 },
    berthX: 7.75
};

export class DrawbridgePhysics extends ChallengeWorld {
    private readonly bridge: Body;
    private readonly boat: Body;
    private readonly motor: PrismaticJoint;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const { shortArm, longArm, deckHalfHeight, peg } = DRAWBRIDGE;
        this.bridge = this.world.createDynamicBody({ position: Vec2(DRAWBRIDGE.pivot), angularDamping: 0.55 });
        this.bridge.createFixture(Box(shortArm / 2, deckHalfHeight, Vec2(-shortArm / 2, 0)), {
            density: 1.55,
            friction: 0.8
        });
        this.bridge.createFixture(Box(longArm / 2, deckHalfHeight, Vec2(longArm / 2, 0)), {
            density: 0.52,
            friction: 0.8
        });
        this.bridge.createFixture(Circle(Vec2(peg.x, peg.y), peg.radius), { density: 0.2, friction: 0.7 });
        const hinge = { enableLimit: true, lowerAngle: 0, upperAngle: 0.93 };
        this.world.createJoint(RevoluteJoint(hinge, this.anchor, this.bridge, Vec2(DRAWBRIDGE.pivot)));

        this.boat = this.world.createDynamicBody({ position: Vec2(DRAWBRIDGE.boatStart), bullet: true });
        this.boat.createFixture(
            Polygon([Vec2(-1.05, 0.15), Vec2(-0.75, -0.32), Vec2(0.77, -0.32), Vec2(1.0, 0.15)]),
            1
        );
        this.boat.createFixture(Box(0.58, 0.38, Vec2(0, 0.53)), 1);
        this.boat.createFixture(Box(0.14, 0.21, Vec2(-0.25, 1.12)), 1);
        this.props.set('boat', this.boat);
        this.props.set('bridge', this.bridge);
        const tug = { enableMotor: true, maxMotorForce: 2.3, motorSpeed: 0 };
        this.motor = PrismaticJoint(tug, this.anchor, this.boat, Vec2(DRAWBRIDGE.boatStart), Vec2(1, 0));
        this.world.createJoint(this.motor);
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.elapsed += FIXED_STEP;
        if (this.elapsed > 0.8) {
            this.motor.setMotorSpeed(-1.22);
        }
        this.world.step(FIXED_STEP);
        if (this.boat.getPosition().x <= DRAWBRIDGE.berthX) {
            this.result = 'berthed';
        }
        else if (this.elapsed >= 15) {
            this.result = 'blocked';
        }
    }
}
