import { RevoluteJoint, Vec2 } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld, FIXED_STEP } from './challenge-world.ts';
import { createBlockFixture, createPegFixture } from './prop-fixtures.ts';

export class SmallMoons extends ChallengeWorld {
    private readonly scope: Body;
    private readonly blue: Body;
    private entered = false;
    private exited = false;
    private sighted = false;
    private struck = false;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const mount = this.createProp({ name: 'scope-pins', type: 'static', x: 0, y: 0 });
        for (const [x, y] of [[2.6, 5.7], [5.3, 4.6]]) {
            createPegFixture(mount, { x, y, radius: 0.15, density: 0, color: '#b79552' });
        }
        this.scope = this.createProp({ name: 'telescope', type: 'dynamic', x: 8.45, y: 2.85 });
        for (const y of [-0.4, 0.4]) {
            createBlockFixture(this.scope, {
                x: 0.9,
                y,
                width: 3.9,
                height: 0.12,
                density: 0.22,
                friction: 0.2,
                color: '#49686c'
            });
        }
        createBlockFixture(this.scope, {
            x: -1.68,
            y: -0.4,
            width: 1.45,
            height: 0.16,
            density: 0.1,
            friction: 0.5,
            color: '#d4a65a'
        });
        this.world.createJoint(
            RevoluteJoint(
                { enableLimit: true, lowerAngle: 0, upperAngle: 0.29 },
                this.anchor,
                this.scope,
                this.scope.getPosition()
            )
        );
        const marble = this.createProp({ name: 'amber-marble', type: 'dynamic', x: 3.1, y: 7.35 });
        createPegFixture(marble, { x: 0, y: 0, radius: 0.29, density: 9, color: '#e8a034' });
        this.world.on('begin-contact', (contact) => {
            const a = contact.getFixtureA().getBody();
            const b = contact.getFixtureB().getBody();
            if ((a === marble && b === this.scope) || (b === marble && a === this.scope)) {
                this.struck = true;
            }
        });
        this.blue = this.createProp({ name: 'blue-marble', type: 'static', x: 11.9, y: 3.72 });
        createPegFixture(this.blue, { x: 0, y: 0, radius: 0.23, density: 1, color: '#48a9c5' });
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        if (this.struck && !this.sighted && this.scope.getAngle() > 0.19) {
            this.sighted = true;
            this.scope.setStatic();
            this.blue.setDynamic();
            this.blue.setLinearVelocity(Vec2(-4.1, 0.6));
        }
        const at = this.scope.getLocalPoint(this.blue.getPosition());
        if (this.sighted && at.x > 1.5 && at.x < 2.8 && Math.abs(at.y) < 0.36) {
            this.entered = true;
        }
        if (this.entered && at.x < -0.98 && Math.abs(at.y) < 0.4) {
            this.exited = true;
        }
        if (this.exited) {
            this.result = 'discovered';
        }
        else if (this.elapsed > 12 || this.blue.getPosition().y < 0.55) {
            this.result = 'cocoa';
        }
    }
}
