import {
    RevoluteJoint,
    Vec2
} from 'planck';
import type {
    Body,
    Fixture
} from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import {
    ChallengeWorld,
    FIXED_STEP
} from './challenge-world.ts';
import { POSTCARD_RESULTS } from './postcard-layout.ts';
import type { PostcardLayout } from './postcard-layout.ts';
import {
    createBlockFixture,
    createCutoutFixture,
    createPegFixture,
    PROP_FRICTION
} from './prop-fixtures.ts';

export class Orchard extends ChallengeWorld {
    private readonly apple: Body;
    private readonly basket: Body;
    private settled = 0;

    constructor(strokes: readonly BoardStroke[], layout: PostcardLayout) {
        super(strokes);
        const { center, direction, lift } = layout;
        const branch = this.createProp({ name: 'branch', type: 'static', x: center, y: lift });
        createPegFixture(branch, { x: -3 * direction, y: 4.3, radius: 0.16, color: '#7e5137', density: 0 });
        createPegFixture(branch, { x: -0.4 * direction, y: 3.45, radius: 0.16, color: '#7e5137', density: 0 });
        this.apple = this.createProp({ name: 'apple', type: 'dynamic', x: center - 2.45 * direction, y: 6.7 + lift });
        createPegFixture(this.apple, { x: 0, y: 0, radius: 0.34, color: '#e6553c', density: 1 });
        const basketX = center + (2.75 + 0.25 * lift) * direction;
        this.basket = this.createProp({ name: 'basket', type: 'static', x: basketX, y: 0.65 + lift });
        createBlockFixture(this.basket, {
            x: 0,
            y: 0,
            width: 3.15,
            height: 0.24,
            color: '#a5673b',
            density: 0,
            friction: PROP_FRICTION
        });
        for (const side of [-1, 1]) {
            createBlockFixture(this.basket, {
                x: side * 1.5,
                y: 0.52,
                width: 0.17,
                height: 1.1,
                color: '#be8454',
                density: 0,
                friction: PROP_FRICTION
            });
        }
    }

    step(): void {
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const fruit = this.apple.getPosition();
        const basket = this.basket.getPosition();
        const inside = Math.abs(fruit.x - basket.x) < 1.32 && fruit.y > basket.y + 0.2 && fruit.y < basket.y + 0.95;
        this.settled = inside && this.apple.getLinearVelocity().length() < 0.28 ? this.settled + FIXED_STEP : 0;
        if (this.settled > 0.45) {
            this.result = POSTCARD_RESULTS.orchard.solved;
        }
        else if (this.elapsed > 12) {
            this.result = POSTCARD_RESULTS.orchard.missed;
        }
    }
}

export class Belfry extends ChallengeWorld {
    private rang = false;

    constructor(strokes: readonly BoardStroke[], layout: PostcardLayout) {
        super(strokes);
        const height = 5.55 + layout.lift;
        const striker = this.createFrame(layout, height);
        const bell = this.createBell(layout, height);
        this.world.createJoint(RevoluteJoint({}, this.anchor, bell, Vec2(layout.center, height)));
        this.world.on('begin-contact', (contact) => {
            const a = contact.getFixtureA();
            const b = contact.getFixtureB();
            if ((a === striker && b.getBody() === bell) || (b === striker && a.getBody() === bell)) {
                this.rang = true;
            }
        });
    }

    step(): void {
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        if (this.rang) {
            this.result = POSTCARD_RESULTS.belfry.solved;
        }
        else if (this.elapsed > 8) {
            this.result = POSTCARD_RESULTS.belfry.missed;
        }
    }

    /** Creates the static beam and pin, and returns the striker the bell must hit. */
    private createFrame(layout: PostcardLayout, height: number): Fixture {
        const { center, direction, lift } = layout;
        const frame = this.createProp({ name: 'belfry', type: 'static', x: center, y: height });
        createBlockFixture(frame, {
            x: 0,
            y: 0.77,
            width: 2.45,
            height: 0.19,
            color: '#80523b',
            density: 0,
            friction: PROP_FRICTION
        });
        createPegFixture(frame, { x: 0, y: 0, radius: 0.17, color: '#8d7547', density: 0 });
        return createPegFixture(frame, {
            x: direction * (1.72 + 0.12 * lift),
            y: -1.25,
            radius: 0.22,
            color: '#b54f3a',
            density: 0
        });
    }

    private createBell(layout: PostcardLayout, height: number): Body {
        const bell = this.createProp({ name: 'bell', type: 'dynamic', x: layout.center, y: height });
        createBlockFixture(bell, {
            x: 0,
            y: -0.46,
            width: 0.18,
            height: 0.88,
            color: '#926738',
            density: 0.45,
            friction: PROP_FRICTION
        });
        createCutoutFixture(bell, {
            points: [[-0.99, -1.65], [0.99, -1.65], [0.7, -1.19], [0.53, -0.64], [-0.53, -0.64], [-0.7, -1.19]],
            color: '#c49a46',
            density: 0.65
        });
        createBlockFixture(bell, {
            x: -layout.direction * 1.15,
            y: -0.28,
            width: 2.25,
            height: 0.15,
            color: '#805638',
            density: 0.12,
            friction: PROP_FRICTION
        });
        return bell;
    }
}

export class Beacon extends ChallengeWorld {
    private readonly arm: Body;
    private readonly lamp: Vec2;
    private readonly goalHeight: number;
    private held = 0;

    constructor(strokes: readonly BoardStroke[], layout: PostcardLayout) {
        super(strokes);
        const { center, direction, lift } = layout;
        const height = 2.65 + lift;
        const tower = this.createProp({ name: 'tower', type: 'static', x: center, y: height });
        createCutoutFixture(tower, {
            points: [[-0.6, -height], [0.6, -height], [0.13, -0.3], [-0.13, -0.3]],
            color: '#b17c5b',
            density: 0
        });
        createPegFixture(tower, { x: 0, y: 0, radius: 0.14, color: '#ad8751', density: 0 });
        this.arm = this.createProp({ name: 'lanternArm', type: 'dynamic', x: center, y: height });
        createBlockFixture(this.arm, {
            x: 0,
            y: 0,
            width: 5.2,
            height: 0.18,
            color: '#456764',
            density: 0.65,
            friction: PROP_FRICTION
        });
        createBlockFixture(this.arm, {
            x: -direction * 2.52,
            y: 0.19,
            width: 0.13,
            height: 0.4,
            color: '#98714d',
            density: 0.4,
            friction: PROP_FRICTION
        });
        this.lamp = Vec2(direction * 2.18, 0.38);
        createPegFixture(this.arm, { x: this.lamp.x, y: this.lamp.y, radius: 0.31, color: '#f4be4d', density: 0.8 });
        const swing = { enableLimit: true, lowerAngle: -0.6, upperAngle: 0.6 };
        this.world.createJoint(RevoluteJoint(swing, this.anchor, this.arm, Vec2(center, height)));
        this.goalHeight = height + 1.15 + 0.22 * lift;
    }

    step(): void {
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        this.held = this.arm.getWorldPoint(this.lamp).y >= this.goalHeight ? this.held + FIXED_STEP : 0;
        if (this.held >= 1) {
            this.result = POSTCARD_RESULTS.beacon.solved;
        }
        else if (this.elapsed > 9) {
            this.result = POSTCARD_RESULTS.beacon.missed;
        }
    }
}
