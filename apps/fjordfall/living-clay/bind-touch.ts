import type { Edit } from './creation.ts';
import { finishStroke } from './finish-stroke.ts';
import type { Journey } from './journey.ts';
import { moveStroke } from './move-stroke.ts';
import { halo, resetTrace, ring, type Stroke } from './stroke.ts';

export function bindTouch(game: Journey) {
    const view = game.view;
    const canvas = view.canvas;
    const fingers = new Map<number, number>();
    let stroke: Stroke | undefined;
    let timer = 0;
    let paintFrame = 0;
    let edit: Edit | undefined;

    function clear() {
        window.clearTimeout(timer);
        cancelAnimationFrame(paintFrame);
        paintFrame = 0;
        resetTrace();
        view.held = false;
        view.previewBridge = false;
        view.previewStones = 0;
        stroke = undefined;
        edit = undefined;
    }

    function cancel() {
        const refresh = !!edit;
        clear();
        if (refresh) {
            game.refresh();
        }
    }

    function down(event: PointerEvent) {
        if (event.button !== 0) {
            return;
        }
        canvas.setPointerCapture(event.pointerId);
        fingers.set(event.pointerId, event.clientX);
        if (fingers.size > 1 || game.blocked) {
            cancel();
            return;
        }
        const p = { x: event.clientX, y: event.clientY };
        const contact = view.hit(p);
        const anchor = contact && game.friend?.volume.contact(contact);
        clear();
        view.held = true;
        stroke = {
            points: [p],
            anchor,
            ink: [],
            yaw: view.yaw,
            held: false,
            onFriend: !!contact,
            pull: false
        };
        if (view.mode === 'play' && contact && !game.trip.moving) {
            timer = window.setTimeout(() => {
                clear();
                game.show('shape');
            }, 440);
        }
        if (view.mode === 'shape' && anchor) {
            ring(p);
            timer = window.setTimeout(() => {
                if (stroke) {
                    stroke.held = true;
                    halo.setAttribute('r', '30');
                    game.say('Bend now, or lift to press.');
                }
            }, 370);
        }
    }

    function move(event: PointerEvent) {
        if (!fingers.has(event.pointerId)) {
            return;
        }
        const old = fingers.get(event.pointerId)!;
        fingers.set(event.pointerId, event.clientX);
        if (!stroke) {
            if (fingers.size >= 2 && view.mode === 'shape' && !game.blocked) {
                view.yaw += (event.clientX - old) * .013;
            }
            return;
        }
        const next = moveStroke(game, stroke, { point: { x: event.clientX, y: event.clientY }, timer });
        if (next) {
            edit = next;
            if (next.kind !== 'paint' && !paintFrame) {
                paintFrame = requestAnimationFrame(() => {
                    paintFrame = 0;
                    if (edit) {
                        game.preview(edit);
                    }
                });
            }
        }
    }
    function release(event: PointerEvent) {
        move(event);
        fingers.delete(event.pointerId);
        if (!stroke) {
            return;
        }
        finishStroke(game, stroke, edit);
        clear();
    }
    function interrupt() {
        fingers.clear();
        cancel();
    }
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', interrupt);
    canvas.addEventListener('lostpointercapture', (e) => {
        if (fingers.has(e.pointerId)) {
            interrupt();
        }
    });
    window.addEventListener('blur', interrupt);
    window.addEventListener('resize', () => {
        interrupt();
        view.resize();
    });
    document.addEventListener('visibilitychange', interrupt);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            interrupt();
            game.show(view.mode);
        }
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            interrupt();
            game.undo();
        }
    });
}
