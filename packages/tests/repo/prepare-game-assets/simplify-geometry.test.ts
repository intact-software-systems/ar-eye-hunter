import { Document } from '@gltf-transform/core';
import { expect, it } from 'vitest';

import { simplifyGeometry } from '../../../../scripts/prepare-game-assets/simplify-geometry.ts';

it('reduces a tilted panel without blending away its narrow painted stripe', async () => {
    const document = new Document();
    const buffer = document.createBuffer();
    const positions: number[] = [];
    const colours: number[] = [];
    for (let x = 0; x < 9; x++) {
        for (let y = 0; y < 8; y++) {
            for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
                positions.push(x + u, y + v, x + u + y + v);
                colours.push(0, x === 4 ? 0.125 : 0, 0);
            }
        }
    }
    const primitive = document.createPrimitive()
        .setAttribute('POSITION', document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(new Float32Array(positions)))
        .setAttribute('COLOR_0', document.createAccessor().setBuffer(buffer).setType('VEC3').setArray(new Float32Array(colours)));
    document.createMesh().addPrimitive(primitive);

    await simplifyGeometry(document, { ratio: 0.2, error: 0.035 });

    const indices = primitive.getIndices();
    const colour = primitive.getAttribute('COLOR_0');
    const position = primitive.getAttribute('POSITION');
    if (!indices || !colour || !position) {
        throw new Error('Missing indexed panel with vertex colours');
    }
    expect(indices.getCount()).toBeLessThan(positions.length / 3);
    let stripeArea = 0;
    for (let i = 0; i < indices.getCount(); i += 3) {
        const corners = [0, 1, 2].map((offset) => indices.getScalar(i + offset));
        const [a, b, c] = corners.map((index) => position.getElement(index, []));
        const green = corners.map((index) => colour.getElement(index, [])[1]);
        expect(green).toEqual([green[0], green[0], green[0]]);
        if (green[0] === 0.125) {
            expect([a[0], b[0], c[0]]).toEqual(expect.arrayContaining([4, 5]));
            stripeArea += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
        }
    }
    expect(stripeArea).toBe(8);
});
