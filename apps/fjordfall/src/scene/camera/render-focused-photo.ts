import type { PerspectiveCamera } from 'three';

export type PhotoFocus = 'Near' | 'Medium' | 'Far';

interface RenderFocusedPhotoInput {
    readonly camera: PerspectiveCamera;
    readonly focus: PhotoFocus;
    readonly destination: Pick<CanvasRenderingContext2D, 'globalAlpha' | 'drawImage'>;
    readonly render: (sample: PerspectiveCamera) => HTMLCanvasElement;
}

const focusDepth = { Near: 3, Medium: 12, Far: 60 };
// End on axis so the WebGL canvas also shows the original composition.
const apertureOffsets = [
    [.032, 0],
    [-.032, 0],
    [0, .032],
    [0, -.032],
    [.014, .014],
    [-.014, -.014],
    [.014, -.014],
    [-.014, .014],
    [0, 0]
] as const;

export function renderFocusedPhoto({ camera, focus, destination, render }: RenderFocusedPhotoInput): void {
    const alpha = destination.globalAlpha;
    const sample = camera.clone();
    try {
        for (const [index, [x, y]] of apertureOffsets.entries()) {
            sample.position.copy(camera.position);
            sample.translateX(x);
            sample.translateY(y);
            sample.updateMatrixWorld();

            // Offset the frustum by exactly the parallax at the chosen plane.
            const projection = sample.projectionMatrix.copy(camera.projectionMatrix).elements;
            projection[8] -= projection[0] * x / focusDepth[focus];
            projection[9] -= projection[5] * y / focusDepth[focus];
            sample.projectionMatrixInverse.copy(sample.projectionMatrix).invert();

            // Running mean of opaque renders, copied before WebGL discards each frame.
            destination.globalAlpha = 1 / (index + 1);
            destination.drawImage(render(sample), 0, 0);
        }
    }
    finally {
        destination.globalAlpha = alpha;
    }
}
