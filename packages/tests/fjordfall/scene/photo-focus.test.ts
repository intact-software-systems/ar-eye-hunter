// @vitest-environment happy-dom
import * as THREE from 'three';
import { expect, it } from 'vitest';

import { renderFocusedPhoto } from '../../../../apps/fjordfall/src/scene/camera/render-focused-photo.ts';

function createCamera() {
    const camera = new THREE.PerspectiveCamera(65, .75, .1, 300);
    camera.position.set(4, 12, -7);
    camera.rotation.set(.25, -.45, .15, 'YXZ');
    camera.updateMatrixWorld();
    return camera;
}

const planes = [
    { focus: 'Near', depth: 3 },
    { focus: 'Medium', depth: 12 },
    { focus: 'Far', depth: 60 }
] as const;

it.each(planes)('keeps the $focus plane sharp and spreads both axes at other depths', ({ focus }) => {
    const camera = createCamera();
    const source = document.createElement('canvas');
    for (const plane of planes) {
        const point = camera.localToWorld(new THREE.Vector3(.5, -.4, -plane.depth));
        const expected = point.clone().project(camera);
        const bounds = new THREE.Box3();
        const average = new THREE.Vector3();
        const projection = new THREE.Vector3();
        const destination = {
            globalAlpha: .7,
            drawImage(image: CanvasImageSource) {
                expect(image).toBe(source);
                bounds.expandByPoint(projection);
                average.lerp(projection, this.globalAlpha);
            }
        };
        renderFocusedPhoto({
            camera,
            focus,
            destination,
            render(sample) {
                projection.copy(point).project(sample);
                return source;
            }
        });

        expect(average.distanceTo(expected)).toBeLessThan(1e-8);
        expect(destination.globalAlpha).toBe(.7);
        const span = bounds.getSize(new THREE.Vector3());
        if (plane.focus === focus) {
            expect(span.length()).toBeLessThan(1e-8);
        }
        else {
            expect(span.x).toBeGreaterThan(.001);
            expect(span.y).toBeGreaterThan(.001);
        }
    }
    expect(camera.matrixWorld).toEqual(createCamera().matrixWorld);
    expect(camera.projectionMatrix).toEqual(createCamera().projectionMatrix);
});

it('leaves the camera and blend state intact if copying a photo fails', () => {
    const camera = createCamera();
    const source = document.createElement('canvas');
    const destination = {
        globalAlpha: .4,
        drawImage() {
            throw new Error('copy failed');
        }
    };
    expect(() => renderFocusedPhoto({ camera, focus: 'Near', destination, render: () => source })).toThrow('copy failed');
    expect(destination.globalAlpha).toBe(.4);
    expect(camera.matrixWorld).toEqual(createCamera().matrixWorld);
    expect(camera.projectionMatrix).toEqual(createCamera().projectionMatrix);
});
