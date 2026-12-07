import assert from 'node:assert/strict';
import { test } from 'vitest';

import { simplifyStroke } from '../src/drawing-world.js';
import { DrawbridgePhysics } from '../src/drawbridge-physics.js';

function finish(strokes) {
    const drawbridge = new DrawbridgePhysics(strokes);
    while (!drawbridge.result) {
        drawbridge.step();
    }
    return drawbridge;
}

test('a lowered bridge blocks the tug, a weight on its short arm lets it berth', () => {
    assert.equal(finish([]).result, 'blocked');
    const weight = [{ points: [{ x: 2.6, y: 5.4 }, { x: 3.3, y: 5.8 }, { x: 3.4, y: 5.35 }, { x: 2.7, y: 5.35 }] }];
    assert.equal(finish(weight).result, 'berthed');
});

test('a hoop retains its hole and hangs on the exposed bridge peg', () => {
    const points = Array.from({ length: 41 }, (_, i) => ({
        x: 2.75 + Math.cos(i * Math.PI / 20) * 0.52,
        y: 3.85 + Math.sin(i * Math.PI / 20) * 0.55
    }));
    const simulation = new DrawbridgePhysics([{ points: simplifyStroke(points) }]);
    for (let i = 0; i < 360; i++) {
        simulation.step();
    }
    assert.ok(simulation.bridge.getAngle() > 0.3);
    assert.ok(simulation.ink[0].getWorldCenter().y > 1);
});

test('retracing the same line adds ink mass without multiplying its ground contacts', () => {
    const left = { x: 12, y: .075 };
    const right = { x: 13, y: .075 };
    const single = new DrawbridgePhysics([{ points: [left, right] }]);
    const retraced = new DrawbridgePhysics([{ points: [left, right, left, right] }]);
    assert.ok(Math.abs(retraced.ink[0].getMass() - 3 * single.ink[0].getMass()) < 1e-8);
    assert.ok(Math.abs(retraced.ink[0].getInertia() - 3 * single.ink[0].getInertia()) < 1e-8);
    single.step();
    retraced.step();
    assert.equal(retraced.world.getContactCount(), single.world.getContactCount());
});
