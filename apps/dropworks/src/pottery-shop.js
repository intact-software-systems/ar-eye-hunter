import { RevoluteJoint, Vec2 } from 'planck';

import { fixedStep } from './drawing-world.js';
import { block, cutout, peg, WorkshopProps } from './workshop-props.js';

export class PotteryShop extends WorkshopProps {
    constructor(strokes) {
        super(strokes);
        const shelf = this.prop('shelf', 'static', 0, 0);
        block(shelf, 10.1, 1.72, 5.6, 0.22, '#ac704a');
        this.shutter = this.prop('shutter', 'dynamic', 6.65, 5.35);
        block(this.shutter, 1.5, 0, 3, 0.24, '#608266', 0.44);
        peg(this.shutter, 2.75, 0.18, 0.13, '#bd9747', 0.4);
        this.hinge = this.world.createJoint(RevoluteJoint({
            enableLimit: true, lowerAngle: -Math.PI / 2, upperAngle: 0,
            enableMotor: true, motorSpeed: 0.8, maxMotorTorque: 5.8
        }, this.anchor, this.shutter, Vec2(6.65, 5.35)));
        this.latched = false;
        this.vase = this.prop('vase', 'dynamic', 10.55, 2.55);
        cutout(this.vase, [[-0.23,-0.7],[0.23,-0.7],[0.44,-0.15],[0.41,0.27],[0.2,0.48],[-0.2,0.48],[-0.41,0.27],[-0.44,-0.15]], '#315a89', 1);
        block(this.vase, 0, 0.55, 0.33, 0.19, '#315a89', 1);
        block(this.vase, 0, 0.68, 0.48, 0.08, '#c9d4c5', 0.7);
        this.quiet = 0;
    }

    step() {
        if (this.result) {
            return;
        }
        this.elapsed += fixedStep;
        this.world.step(fixedStep);
        if (this.shutter.getAngle() < -0.38 && this.hinge.isMotorEnabled()) {
            this.hinge.enableMotor(false);
        }
        if (!this.latched && this.shutter.getAngle() < -1.48) {
            this.latched = true;
            this.hinge.setLimits(-Math.PI / 2, -1.48);
        }
        const at = this.vase.getPosition();
        const upright = Math.cos(this.vase.getAngle()) > 0.97 && at.x > 7.3 && at.x < 12.9 && Math.abs(at.y - 2.55) < 0.12;
        const settled = upright && this.vase.getLinearVelocity().length() < 0.15 && Math.abs(this.vase.getAngularVelocity()) < 0.15;
        this.quiet = this.latched && settled ? this.quiet + fixedStep : 0;
        if (this.quiet > 1) {
            this.result = 'sheltered';
        } else if (at.y < 1.3 || this.elapsed > 12) {
            this.result = 'unprotected';
        }
    }
}
