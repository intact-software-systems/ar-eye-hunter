import * as THREE from 'three';
import { expect, it } from 'vitest';

import { FaceExpression, pipEyes } from '../../../../../apps/fjordfall/src/scene/face/face-expression.ts';

function visibleBounds(design: FaceExpression.Design) {
    const face = new FaceExpression(design, 1);
    face.look(undefined, 0, true);
    const bounds = new THREE.Box3().setFromObject(face.root, true);
    face.dispose();
    return bounds;
}

it('places brows above the eyes, a raised nose out front and the mouth below, with distinct silhouettes', () => {
    const plain = visibleBounds(pipEyes);
    const brows = (['Soft', 'Bold', 'Wild'] as const).map((brows) => visibleBounds({ ...pipEyes, brows }).max.y);
    const noses = (['Button', 'Snout', 'Beak'] as const).map((nose) => visibleBounds({ ...pipEyes, nose }).max.z);
    const mouths = (['Smile', 'Fangs', 'Surprise'] as const).map((mouth) => visibleBounds({ ...pipEyes, mouth }).min.y);
    expect(Math.min(...brows)).toBeGreaterThan(plain.max.y);
    expect(Math.min(...noses)).toBeGreaterThan(plain.max.z);
    expect(Math.max(...mouths)).toBeLessThan(plain.min.y);
    for (const extents of [brows, noses, mouths]) {
        expect(new Set(extents).size).toBe(3);
    }
});

it('raises brows and opens a smile to greet a visitor, holding still without a blink in reduced motion', () => {
    const face = new FaceExpression({ ...pipEyes, personality: 'Curious', brows: 'Bold', mouth: 'Smile' }, 1);
    const visitor = { x: .2, y: .5, z: 2 };
    const bounds = () => new THREE.Box3().setFromObject(face.root, true);
    face.look(undefined, 0, true);
    const waiting = bounds();
    expect(waiting.min.y).toBeLessThan(-.3);
    face.look(visitor, 0, true);
    const greeting = bounds();
    expect(greeting.max.y).toBeGreaterThan(waiting.max.y);
    expect(greeting.min.y).toBeLessThan(waiting.min.y);
    face.look(visitor, 152, true);
    expect(bounds()).toEqual(greeting);
    face.look(undefined, 152, true);
    expect(bounds()).toEqual(waiting);
    face.dispose();
});
