import type { FjordScene } from '../../scene/fjord-scene.ts';
import { SpatialInput, type DrawingSession } from './spatial-input.ts';

export function bindSpatialCanvas(canvas: HTMLCanvasElement, scene: FjordScene, session: DrawingSession) {
    const stage = scene.startDrawing(session.item);
    const input = new SpatialInput(stage);
    const events = new AbortController();
    const { signal } = events;
    const interrupt = () => input.interrupt(session);
    const resize = new ResizeObserver(interrupt);
    resize.observe(canvas);
    function point({ clientX, clientY }: PointerEvent) {
        const rect = canvas.getBoundingClientRect();
        return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height, clientX, clientY };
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
            input.keyboard(event.key, session);
        }
    }, { signal });
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        interrupt();
        stage.turn(0, 0, Math.exp(-event.deltaY * .001));
    }, { signal, passive: false });
    return () => {
        events.abort();
        resize.disconnect();
        stage.dispose();
        session.busy(false);
    };
}
