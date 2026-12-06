import assert from 'node:assert/strict';
import test from 'node:test';

import { simplifyStroke } from '../src/drawing-world.js';
import { HarborPhysics } from '../src/harbor-physics.js';

function finish(strokes) {
    const harbor = new HarborPhysics(strokes);
    while (!harbor.result) {
        harbor.step();
    }
    return harbor;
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
    const simulation = new HarborPhysics([{ points: simplifyStroke(points) }]);
    for (let i = 0; i < 360; i++) {
        simulation.step();
    }
    assert.ok(simulation.bridge.getAngle() > 0.3);
    assert.ok(simulation.ink[0].getWorldCenter().y > 1);
});
