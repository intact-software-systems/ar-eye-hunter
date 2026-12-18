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

it('raises only the left eye by one step while fixed gaze keeps both pupils facing left', () => {
    const positions = { leftEye: { x: 0, y: 1 } };
    const face = new FaceExpression({ ...pipEyes, positions, gaze: 'Left', highlight: 'Twin' }, 2);
    try {
        for (const visitor of [undefined, { x: -1, y: 0, z: 1 }]) {
            face.look(visitor, 152, true);
            const [left, right] = face.root.children;
            expect(left.position.y).toBeCloseTo(.2);
            expect(right.position.y).toBe(0);
            for (const eye of [left, right]) {
                const pupil = eye.getObjectByName('Pupil')!;
                expect(pupil.position.x).toBeLessThan(-.1);
                expect(eye.getObjectsByProperty('name', 'Gleam')).toHaveLength(2);
            }
        }
    }
    finally {
        face.dispose();
    }
});

it('keeps the lens looking left in world space after a flip', () => {
    for (const flip of [false, true]) {
        const face = new FaceExpression({ ...pipEyes, style: 'Lens', gaze: 'Left', flip }, 1);
        face.look({ x: 1, y: 0, z: 1 }, 0, true);
        const pupil = face.root.getObjectByName('Pupil')!;
        expect(pupil.getWorldPosition(new THREE.Vector3()).x).toBeLessThan(-.1);
        face.dispose();
    }
});

it('sets relief on a single rimmed lens even without downloaded models or reflections', () => {
    const lens = { ...pipEyes, style: 'Lens', highlight: 'None' } as const;
    const flat = visibleBounds({ ...lens, eyeDepth: 'Flat' });
    const round = visibleBounds(lens);
    const raised = visibleBounds({ ...lens, eyeDepth: 'Raised' });
    expect(flat.max.z).toBeLessThan(round.max.z);
    expect(raised.max.z).toBeGreaterThan(round.max.z);
    expect(raised.min.z).toBeCloseTo(0, 6);
    expect(round.max.x).toBeGreaterThan(visibleBounds({ ...pipEyes, style: 'Eye' }).max.x);
    const face = new FaceExpression(lens, 1);
    expect(face.root.getObjectsByProperty('name', 'Gleam')).toHaveLength(0);
    expect(face.root.getObjectsByProperty('name', 'Pupil')).toHaveLength(1);
    face.dispose();
});
