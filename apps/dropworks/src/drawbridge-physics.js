import { Box, Circle, Polygon, PrismaticJoint, RevoluteJoint, Vec2 } from 'planck';

import { DrawingWorld, fixedStep } from './drawing-world.js';

export const drawbridge = {
    pivot: { x: 5.2, y: 3.45 },
    shortArm: 2.65,
    longArm: 5.55,
    deckHalfHeight: 0.14,
    peg: { x: -2.45, y: 0.32, radius: 0.22 },
    boatStart: { x: 14.55, y: 2.15 },
    berthX: 7.75
};

export class DrawbridgePhysics extends DrawingWorld {
    constructor(strokes) {
        super(strokes);
        const anchor = this.anchor;

        const { shortArm, longArm, deckHalfHeight, peg } = drawbridge;
        this.bridge = this.world.createDynamicBody({ position: Vec2(drawbridge.pivot), angularDamping: 0.55 });
        this.bridge.createFixture(Box(shortArm / 2, deckHalfHeight, Vec2(-shortArm / 2, 0)), { density: 1.55, friction: 0.8 });
        this.bridge.createFixture(Box(longArm / 2, deckHalfHeight, Vec2(longArm / 2, 0)), { density: 0.52, friction: 0.8 });
        this.bridge.createFixture(Circle(Vec2(peg.x, peg.y), peg.radius), { density: 0.2, friction: 0.7 });
        this.world.createJoint(RevoluteJoint({ enableLimit: true, lowerAngle: 0, upperAngle: 0.93 }, anchor, this.bridge, Vec2(drawbridge.pivot)));

        this.boat = this.world.createDynamicBody({ position: Vec2(drawbridge.boatStart), bullet: true });
        this.boat.createFixture(Polygon([Vec2(-1.05, 0.15), Vec2(-0.75, -0.32), Vec2(0.77, -0.32), Vec2(1.0, 0.15)]), 1);
        this.boat.createFixture(Box(0.58, 0.38, Vec2(0, 0.53)), 1);
        this.boat.createFixture(Box(0.14, 0.21, Vec2(-0.25, 1.12)), 1);
        this.props = new Map([['boat', this.boat], ['bridge', this.bridge]]);
        this.motor = this.world.createJoint(PrismaticJoint({ enableMotor: true, maxMotorForce: 2.3, motorSpeed: 0 }, anchor, this.boat, Vec2(drawbridge.boatStart), Vec2(1, 0)));
    }

    step() {
        if (this.result) {
            return;
        }
        this.elapsed += fixedStep;
        if (this.elapsed > 0.8) {
            this.motor.setMotorSpeed(-1.22);
        }
        this.world.step(fixedStep);
        if (this.boat.getPosition().x <= drawbridge.berthX) {
            this.result = 'berthed';
        } else if (this.elapsed >= 15) {
            this.result = 'blocked';
        }
    }
}
