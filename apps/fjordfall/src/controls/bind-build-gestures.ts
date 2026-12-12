import { SELF } from '../rules/object-rule.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { Studio } from '../world/studio.ts';

function tap(event: PointerEvent, scene: FjordScene, studio: Studio) {
    const view = studio.snapshot();
    const point = { x: event.clientX, z: event.clientY };
    if (view.pending) {
        const ground = scene.ground(point);
        if (ground) {
            studio.placeAt(ground);
        }
        return;
    }
    const hit = scene.pick(point);
    if (view.target) {
        if (hit) {
            studio.pickTarget(view.target.action, hit.id === view.selected ? SELF : hit.id);
        }
        return;
    }
    if (view.tool === 'Orbit' || hit?.id !== view.selected) {
        studio.select(hit?.id ?? '');
    }
    else if (hit) {
        studio.sculpt(hit);
    }
}
export function bindBuildGestures(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const contacts = new Map<number, PointerEvent>();
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let distance = 0;
    canvas.addEventListener('pointerdown', (event) => {
        canvas.setPointerCapture(event.pointerId);
        contacts.set(event.pointerId, event);
        distance = contacts.size === 1 ? 0 : Infinity;
    }, options);
    canvas.addEventListener('pointermove', (event) => {
        const previous = contacts.get(event.pointerId);
        if (!previous) {
            return;
        }
        const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
        distance += Math.hypot(dx, dy);
        const other = [...contacts.values()].find((point) => point.pointerId !== event.pointerId);
        contacts.set(event.pointerId, event);
        if (other) {
            const range = (p: PointerEvent) =>
                Math.max(1, Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY));
            scene.pinch(dx / 2, dy / 2, range(previous) / range(event));
        }
        else if (distance > 4) {
            scene.orbit(-dx / 150, dy / 150, 1);
        }
    }, options);
    canvas.addEventListener('pointerup', (event) => {
        if (contacts.delete(event.pointerId) && distance <= 4) {
            tap(event, scene, studio);
        }
    }, options);
    canvas.addEventListener('lostpointercapture', (event) => contacts.delete(event.pointerId), options);
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        scene.orbit(0, 0, Math.exp(event.deltaY / 600));
    }, { ...options, passive: false });
    return () => controller.abort();
}
