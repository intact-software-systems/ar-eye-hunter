import { RevoluteJoint, Vec2 } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld, FIXED_STEP } from './challenge-world.ts';
import { createBlockFixture, createCutoutFixture, createPegFixture } from './prop-fixtures.ts';

export interface BellRelayLayout {
    readonly key: string;
    readonly name: string;
    readonly landingX: number;
    readonly landingY: number;
    readonly cupX: number;
}

export const BELL_RELAY_LAYOUTS: readonly BellRelayLayout[] = [
    { key: 'relay1-short', name: 'Short span', landingX: 8.4, landingY: 3.85, cupX: 13.7 },
    { key: 'relay1-long', name: 'Long span', landingX: 9.5, landingY: 3.6, cupX: 14.1 },
    { key: 'relay1-low', name: 'Low bell', landingX: 8.9, landingY: 3.15, cupX: 13.85 },
    { key: 'relay1-high', name: 'High bell', landingX: 9.1, landingY: 4.05, cupX: 14.2 }
];

export class BellRelay extends ChallengeWorld {
    private readonly amber: Body;
    private readonly blue: Body;
    private readonly gate: Body;
    private readonly cup: Body;
    private rang = false;
    private together = 0;

    constructor(strokes: readonly BoardStroke[], layout: BellRelayLayout) {
        super(strokes);
        const track = this.createProp({ name: 'relay-track', type: 'static', x: 0, y: 0 });
        const { landingX, landingY, cupX } = layout;
        for (const [left, top, right, end] of [
            [0.4, 7.25, 3.4, 5.24], [3.4, 5.24, 4.8, 4.65],
            [landingX, landingY, cupX - 1.8, 2.55]
        ]) {
            createCutoutFixture(track, {
                points: [[left, top - 0.2], [right, end - 0.2], [right, end], [left, top]],
                color: '#326669', density: 0
            });
        }
        for (const [x, y] of [[5.05, 4.34], [landingX - 0.3, landingY - 0.23]]) {
            createPegFixture(track, { x, y, radius: 0.16, density: 0, color: '#b98540' });
        }
        this.cup = this.createProp({ name: 'finish-cup', type: 'static', x: cupX, y: 1 });
        createBlockFixture(this.cup, { x: 0, y: 0, width: 3.2, height: 0.24, color: '#a44f43', density: 0, friction: 0.8 });
        for (const [x, height] of [[-1.54, 0.7], [1.54, 3.1]]) {
            createBlockFixture(this.cup, { x, y: height / 2, width: 0.16, height, color: '#a44f43', density: 0, friction: 0.8 });
        }
        this.amber = this.createMarble('amber-marble', 2.55, 6.25, '#ffac38');
        this.blue = this.createMarble('blue-marble', 1.12, 7.13, '#2291b9');
        this.gate = this.createProp({ name: 'release-gate', type: 'kinematic', x: 1.65, y: 6.9 });
        createBlockFixture(this.gate, { x: 0, y: 0, width: 0.16, height: 1.05, color: '#b94139', density: 0, friction: 0.3 });

        const bell = this.createProp({ name: 'relay-bell', type: 'dynamic', x: landingX + 0.45, y: landingY + 1.05 });
        this.createProp({ name: 'bell-stand', type: 'static', x: bell.getPosition().x, y: bell.getPosition().y });
        createCutoutFixture(bell, {
            points: [[-0.4, -0.74], [0.4, -0.74], [0.22, -0.24], [0, -0.12], [-0.22, -0.24]],
            color: '#edb94d', density: 0.25
        });
        createPegFixture(bell, { x: 0, y: -0.83, radius: 0.12, color: '#bd7437', density: 0.25 });
        this.world.createJoint(RevoluteJoint({}, this.anchor, bell, bell.getPosition()));
        this.world.on('begin-contact', (contact) => {
            const a = contact.getFixtureA().getBody();
            const b = contact.getFixtureB().getBody();
            if ((a === this.amber && b === bell) || (b === this.amber && a === bell)) {
                this.rang = true;
            }
        });
    }

    private createMarble(name: string, x: number, y: number, color: string): Body {
        const marble = this.createProp({ name, type: 'dynamic', x, y });
        createPegFixture(marble, { x: 0, y: 0, radius: 0.24, density: 1.5, color });
        return marble;
    }

    step(): void {
        if (this.result) {
            return;
        }
        if (this.rang && this.gate.getPosition().y < 8.3) {
            this.gate.setLinearVelocity(Vec2(0, 3.5));
        }
        else {
            this.gate.setLinearVelocity(Vec2(0, 0));
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const marbles = [this.amber, this.blue];
        const inCup = marbles.every((marble) => {
            const { x, y } = marble.getPosition();
            return Math.abs(x - this.cup.getPosition().x) < 1.43 && y > 1.1 && y < 1.85;
        });
        this.together = this.rang && inCup ? this.together + FIXED_STEP : 0;
        if (this.together >= 0.5) {
            this.result = 'finished';
        }
        else if (this.elapsed > 16 || marbles.some((marble) => marble.getPosition().y < 0.5)) {
            this.result = this.rang ? 'missed' : 'silent';
        }
    }
}
