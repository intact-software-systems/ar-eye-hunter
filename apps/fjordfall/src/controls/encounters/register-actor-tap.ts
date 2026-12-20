import type { GroundPoint } from '../../world/fjord-world.ts';

export function registerActorTap(
    canvas: HTMLCanvasElement,
    activate: (point: GroundPoint) => void,
    allowed?: () => boolean
) {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let start: PointerEvent | undefined;
    let release: GroundPoint | undefined;
    function cancel() {
        release = undefined;
        start = undefined;
    }
    function stillTapping(event: PointerEvent) {
        return start && event.pointerId === start.pointerId &&
            Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) <= 8;
    }
    // A second finger can land on the movement stick outside the canvas.
    document.addEventListener('pointerdown', (event) => {
        release = undefined;
        start = !start && event.target === canvas && event.isPrimary && event.button === 0 &&
                !document.pointerLockElement &&
                (!allowed || allowed())
            ? event
            : undefined;
    }, { ...options, capture: true });
    canvas.addEventListener('pointermove', (event) => {
        if (start && !stillTapping(event)) {
            cancel();
        }
    }, options);
    canvas.addEventListener('pointercancel', cancel, options);
    canvas.addEventListener('lostpointercapture', () => {
        start = undefined;
    }, options);
    document.addEventListener('pointerlockchange', cancel, options);
    window.addEventListener('blur', cancel, options);
    canvas.addEventListener('pointerup', (event) => {
        release = start && event.timeStamp - start.timeStamp <= 700 && stillTapping(event) && event.button === 0
            ? { x: event.clientX, z: event.clientY }
            : undefined;
        start = undefined;
    }, options);
    // Showing a dialog before the browser delivers its click lets that click press a newly visible tool.
    canvas.addEventListener('click', (event) => {
        const point = release;
        cancel();
        if (point && event.button === 0 && !document.pointerLockElement && (!allowed || allowed())) {
            activate(point);
        }
    }, options);
    return () => controller.abort();
}
