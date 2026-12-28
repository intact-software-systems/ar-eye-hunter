import {
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import type { PhotoFocus } from '../../scene/camera/render-focused-photo.ts';
import { drawBadge } from './draw-badge.ts';
import { photoCrop, type Framing } from './photo-crop.ts';
import type { PhotoCapture } from './photo-mode.tsx';

interface PhotoPreview extends PhotoCapture {
    readonly preview: RefObject<HTMLCanvasElement | null>;
    readonly offset: number;
    readonly focus: PhotoFocus | undefined;
    readonly frame: Framing;
}

export function usePhotoPreview({ source, scene, canvas, report, preview, frame, offset, focus, badge }: PhotoPreview) {
    const { wide } = frame;
    const processed = useRef<HTMLCanvasElement | null>(null);
    const buffer = useRef<HTMLCanvasElement | null>(null);
    const [warning, warn] = useState('');

    useLayoutEffect(() => {
        processed.current = null;
        warn('');
        if (!offset && !focus && !wide) {
            return;
        }
        if (canvas.width !== source.width || canvas.height !== source.height) {
            warn('View resized. Showing the original photo. Reopen Photo mode to apply effects.');
            return;
        }
        const copy = buffer.current ??= createPhotoCanvas(source);
        const context = copy.getContext('2d');
        try {
            if (context) {
                scene.drawPhoto({ destination: context, weatherOffset: offset, focus, wide });
                processed.current = copy;
                return;
            }
        }
        catch {
            // Continue with the original still if rendering an effect fails.
        }
        warn('Effect unavailable. Showing the original photo.');
    }, [source, focus, offset, wide, scene, canvas]);

    useLayoutEffect(() => {
        const target = preview.current;
        if (!target) {
            return;
        }
        const { x, y, width, height } = photoCrop(source, frame);
        if (target.width !== width || target.height !== height) {
            target.width = width;
            target.height = height;
        }
        const context = target.getContext('2d');
        if (!context) {
            report('Cannot preview this photo. Close photo mode and try again.');
            return;
        }
        context.clearRect(0, 0, width, height);
        context.drawImage(processed.current ?? source, x, y, width, height, 0, 0, width, height);
        if (badge) {
            drawBadge(context, badge);
        }
    }, [frame, source, focus, offset, scene, canvas, report, preview, badge]);
    return warning;
}

export function createPhotoCanvas(source: HTMLCanvasElement) {
    const copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    return copy;
}
