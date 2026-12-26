import * as THREE from 'three';
import { expect, it } from 'vitest';

import { FaceExpression, pipEyes } from '../../../../../apps/fjordfall/src/scene/face/face-expression.ts';

it('keeps a manually placed smile in place when the nose is removed and moves one step from centre', () => {
    const design = { ...pipEyes, style: 'Pair', mouth: 'Smile' } as const;
    const positions = { mouth: { x: 1, y: -2 } };
    const plain = new FaceExpression(design, 1);
    const first = new FaceExpression({ ...design, positions: { mouth: { x: 0, y: -1 } } }, 1);
    const placed = new FaceExpression({ ...design, positions }, 1);
    const withNose = new FaceExpression({ ...design, positions, nose: 'Button' }, 1);
    const faces = [plain, first, placed, withNose];
    try {
        const [centre, step, smile, full] = faces.map((face) => {
            face.look(undefined, 0, true);
            return new THREE.Box3().setFromObject(face.root, true).min.y;
        });
        expect(smile).toBeCloseTo(full, 6);
        expect(step - centre).toBeCloseTo(-.1, 6);
    }
    finally {
        for (const face of faces) {
            face.dispose();
        }
    }
});

it('shifts brows, nose and mouth independently in tenths of face span at rest and while greeting', () => {
    const design = { ...pipEyes, personality: 'Curious', brows: 'Wild', nose: 'Beak', mouth: 'Smile' } as const;
    const positions = { brows: { x: 0, y: 3 }, nose: { x: -6, y: 0 }, mouth: { x: 0, y: -2 } };
    const baseline = new FaceExpression(design, 2);
    const shifted = new FaceExpression({ ...design, positions }, 2);
    const nose = new FaceExpression({ ...design, positions: { nose: { x: -4, y: 0 } } }, 2);
    try {
        for (const visitor of [undefined, { x: .4, y: .3, z: 2 }]) {
            const [before, after, noseOnly] = [baseline, shifted, nose].map((face) => {
                face.look(visitor, 0, true);
                return new THREE.Box3().setFromObject(face.root, true);
            });
            expect(after.max.y - before.max.y).toBeCloseTo(.6);
            expect(after.min.y - before.min.y).toBeCloseTo(-.4);
            expect(after.min.x - noseOnly.min.x).toBeCloseTo(-.4);
            expect(noseOnly.max.y).toBe(before.max.y);
            expect(noseOnly.min.y).toBe(before.min.y);
            expect(after.max.x).toBe(before.max.x);
        }
    }
    finally {
        baseline.dispose();
        shifted.dispose();
        nose.dispose();
    }
});
