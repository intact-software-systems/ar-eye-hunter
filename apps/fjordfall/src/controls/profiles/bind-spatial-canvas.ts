import type { FjordScene } from '../../scene/fjord-scene.ts';
import { SpatialInput, type DrawingSession } from './spatial-input.ts';
import type { CanvasPointer } from './spatial-view.ts';

interface CanvasInput<Session> {
    down(id: number, point: CanvasPointer, session: Session): void;
    move(id: number, point: CanvasPointer, session: Session): void;
    up(id: number, point: CanvasPointer, session: Session): void;
    cancel(id: number, session: Session): void;
    interrupt(session: Session): void;
    keyboard(key: string, session: Session, shift: boolean): void;
}

export function bindSpatialCanvas(canvas: HTMLCanvasElement, scene: FjordScene, session: DrawingSession) {
    const stage = scene.startDrawing(session.item);
    const stop = bindCanvasInput(canvas, scene, { input: new SpatialInput(stage), session });
    return () => {
        stop();
        stage.dispose();
    };
}

export function bindCanvasInput<Session>(
    canvas: HTMLCanvasElement,
    scene: FjordScene,
    { input, session }: { readonly input: CanvasInput<Session>; readonly session: Session; }
) {
    const events = new AbortController();
    const { signal } = events;
    const interrupt = () => input.interrupt(session);
    const resize = new ResizeObserver(interrupt);
    resize.observe(canvas);
    function point({ clientX, clientY, pointerType }: PointerEvent): CanvasPointer {
        const rect = canvas.getBoundingClientRect();
        return {
            x: (clientX - rect.left) / rect.width,
            y: (clientY - rect.top) / rect.height,
            clientX,
            clientY,
            pointerType,
            rect
        };
    }
    window.addEventListener('blur', interrupt, { signal });
    canvas.addEventListener('blur', interrupt, { signal });
    canvas.addEventListener('webglcontextlost', interrupt, { signal });
    canvas.addEventListener('pointerdown', (event) => {
        if (event.button === 0) {
            canvas.setPointerCapture(event.pointerId);
            input.down(event.pointerId, point(event), session);
        }
    }, { signal });
    canvas.addEventListener('pointermove', (event) => input.move(event.pointerId, point(event), session), { signal });
    canvas.addEventListener('pointerup', (event) => input.up(event.pointerId, point(event), session), { signal });
    canvas.addEventListener('pointercancel', (event) => input.cancel(event.pointerId, session), { signal });
    canvas.addEventListener('lostpointercapture', (event) => input.cancel(event.pointerId, session), { signal });
    canvas.addEventListener('keydown', (event) => {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', '+', '-'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            input.keyboard(event.key, session, event.shiftKey);
        }
    }, { signal });
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        interrupt();
        scene.orbit(0, 0, Math.exp(event.deltaY * .001));
    }, { signal, passive: false });
    return () => {
        events.abort();
        resize.disconnect();
        interrupt();
    };
}
