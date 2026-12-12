import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld, FIXED_STEP } from './challenge-world.ts';
import { createBlockFixture, createPegFixture } from './prop-fixtures.ts';

export class GravityDepartment extends ChallengeWorld {
    private readonly amber: Body;
    private readonly blue: Body;
    private rang = false;
    private filedFor = 0;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const desk = this.createProp({ name: 'filing-desk', type: 'static', x: 0, y: 0 });
        for (const [x, y] of [[2.6, 5.15], [5.6, 3.75], [10.4, 3.75], [13.4, 5.15]]) {
            createPegFixture(desk, { x, y, radius: 0.15, density: 0, color: '#ba894e' });
        }
        for (const x of [5.6, 8, 10.4]) {
            createBlockFixture(desk, {
                x,
                y: x === 8 ? 2.5 : 1.55,
                width: 0.15,
                height: x === 8 ? 3 : 1.05,
                density: 0,
                friction: 0.6,
                color: '#836343'
            });
        }
        createBlockFixture(desk, { x: 8, y: 1, width: 4.9, height: 0.22, density: 0, friction: 0.7, color: '#8e7254' });
        const bell = createBlockFixture(desk, {
            x: 6.8,
            y: 1.16,
            width: 2.18,
            height: 0.16,
            density: 0,
            friction: 0.6,
            color: '#d5a239'
        });
        this.amber = this.createProp({ name: 'amber-marble', type: 'dynamic', x: 3.1, y: 7.1 });
        this.blue = this.createProp({ name: 'blue-marble', type: 'static', x: 12.9, y: 7.1 });
        for (const [body, color] of [[this.amber, '#f4ab38'], [this.blue, '#289ab5']] as const) {
            createPegFixture(body, { x: 0, y: 0, radius: 0.25, density: 1, color });
        }
        this.world.on('begin-contact', (contact) => {
            const a = contact.getFixtureA();
            const b = contact.getFixtureB();
            if ((a === bell && b.getBody() === this.amber) || (b === bell && a.getBody() === this.amber)) {
                this.rang = true;
            }
        });
    }

    step(): void {
        if (this.result) {
            return;
        }
        if (this.rang && this.blue.isStatic()) {
            this.blue.setDynamic();
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const a = this.amber.getPosition();
        const b = this.blue.getPosition();
        const filed = this.rang && a.x > 5.6 && a.x < 8 && b.x > 8 && b.x < 10.4 &&
            a.y < 2 && b.y < 2 && a.y > 1 && b.y > 1;
        this.filedFor = filed ? this.filedFor + FIXED_STEP : 0;
        if (this.filedFor >= 0.5) {
            this.result = 'approved';
        }
        else if (this.elapsed > 14 || Math.min(a.y, b.y) < 0.6) {
            this.result = 'returned';
        }
    }
}
