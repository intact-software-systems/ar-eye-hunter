import { remapPull, sculptStroke, type BlockStroke } from '../drawing/block-stroke.ts';
import type { SceneHit } from '../drawing/extrusion.ts';
import { computeFaceSelection, type PartTool } from '../parts/part-selection.ts';
import { SELF } from '../rules/object-rule.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { toggleMember } from '../world/group-tools.tsx';
import type { Studio } from '../world/studio.ts';

interface FaceStroke {
    readonly tool: PartTool;
    readonly hits: SceneHit[];
}
interface Sculpting {
    readonly item: WorldObject;
    readonly stroke: BlockStroke;
    readonly hits: SceneHit[];
}

function startSculpting(studio: Studio, hit?: SceneHit): Sculpting | undefined {
    const { mode, ink, brush, target, tool, partTool } = studio.snapshot();
    const item = studio.selection;
    if (mode !== 'Create' || !item || !hit || hit.id !== item.id || partTool || target) {
        return;
    }
    if (tool !== 'Add' && tool !== 'Paint' && tool !== 'Remove') {
        return;
    }
    const hits = [hit];
    return { item, hits, stroke: { ...brush, tool, ink, hits } };
}

function tap(event: PointerEvent, scene: FjordScene, studio: Studio) {
    const view = studio.snapshot();
    const point = { x: event.clientX, z: event.clientY };
    if (view.terrainTool && view.world.terrain) {
        const ground = scene.ground(point);
        if (ground) {
            studio.terrainTool({
                ...view.terrainTool,
                center: { ...view.terrainTool.center, x: Math.floor(ground.x), z: Math.floor(ground.z) }
            });
        }
        return;
    }
    if (view.pending) {
        const ground = scene.placement(point, view.pending, studio.gridSnap);
        if (ground) {
            studio.preview(ground);
        }
        return;
    }
    const hit = scene.pick(point);
    if (view.multi) {
        if (hit) {
            studio.multi(toggleMember(view.multi, hit.id));
        }
        return;
    }
    if (view.target) {
        if (hit) {
            studio.pickTarget(view.target.action, hit.id === view.selected ? SELF : hit.id);
        }
        return;
    }
    if (view.partTool || view.tool === 'Pan') {
        return;
    }
    if (view.tool === 'Orbit' || hit?.id !== view.selected) {
        if (view.mode !== 'Create') {
            studio.select(hit?.id ?? '');
        }
    }
    else if (hit) {
        studio.sculpt(hit);
    }
}
function extendStroke(stroke: FaceStroke, event: PointerEvent, scene: FjordScene) {
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    if (hit?.id === stroke.tool.object && hit.block !== stroke.hits.at(-1)?.block) {
        stroke.hits.push(hit);
    }
}
function orbitGesture(previous: PointerEvent, event: PointerEvent, other: PointerEvent | undefined) {
    const dx = event.clientX - previous.clientX, dy = event.clientY - previous.clientY;
    const range = (point: PointerEvent) =>
        other ? Math.max(1, Math.hypot(other.clientX - point.clientX, other.clientY - point.clientY)) : 1;
    return { dx, dy, zoom: range(previous) / range(event) };
}
export function bindBuildGestures(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const contacts = new Map<number, PointerEvent>();
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const rectangle = document.createElement('div');
    rectangle.style.cssText =
        'position:fixed;pointer-events:none;border:2px solid #54ffd2;background:#54ffd224;z-index:12';
    let start: PointerEvent | undefined;
    let distance = 0;
    let lastTap: PointerEvent | undefined;
    let sculpting: Sculpting | undefined;
    let stroke: FaceStroke | undefined;
    canvas.addEventListener('pointerdown', (event) => {
        scene.finishMotion();
        canvas.setPointerCapture(event.pointerId);
        contacts.set(event.pointerId, event);
        rectangle.remove();
        start = contacts.size === 1 && studio.snapshot().multi ? event : undefined;
        distance = contacts.size === 1 ? 0 : Infinity;
        const tool = studio.snapshot().partTool;
        sculpting = contacts.size === 1 && studio.snapshot().mode === 'Create' && !event.shiftKey
            ? startSculpting(studio, scene.pick({ x: event.clientX, z: event.clientY }))
            : undefined;
        stroke = tool && tool.shape !== 'Orbit' && !tool.pose && contacts.size === 1 ? { tool, hits: [] } : undefined;
        if (stroke) {
            extendStroke(stroke, event, scene);
        }
    }, options);
    canvas.addEventListener('pointermove', (event) => {
        const previous = contacts.get(event.pointerId);
        if (!previous) {
            return;
        }
        const other = [...contacts.values()].find((point) => point.pointerId !== event.pointerId);
        contacts.set(event.pointerId, event);
        if (sculpting) {
            const hit = scene.pick({ x: event.clientX, z: event.clientY });
            if (hit && hit.block !== sculpting.hits.at(-1)?.block) {
                sculpting.hits.push(hit);
            }
            return;
        }
        if (stroke) {
            extendStroke(stroke, event, scene);
            return;
        }
        const { dx, dy, zoom } = orbitGesture(previous, event, other);
        distance += Math.hypot(dx, dy);
        if (start && distance > 4) {
            const x = start.clientX, y = start.clientY;
            Object.assign(rectangle.style, {
                left: Math.min(x, event.clientX) + 'px',
                top: Math.min(y, event.clientY) + 'px',
                width: Math.abs(x - event.clientX) + 'px',
                height: Math.abs(y - event.clientY) + 'px'
            });
            document.body.append(rectangle);
            return;
        }
        if (other) {
            scene.pinch(dx / 2, dy / 2, zoom);
        }
        else if (distance > 4 && (studio.snapshot().tool === 'Pan' || event.shiftKey)) {
            scene.pinch(dx, dy, 1);
        }
        else if (distance > 4 && distance !== Infinity && studio.snapshot().pending) {
            tap(event, scene, studio);
        }
        else if (distance > 4) {
            scene.orbit(-dx / 150, dy / 150, 1);
        }
    }, options);
    canvas.addEventListener('pointerup', (event) => {
        if (!contacts.delete(event.pointerId)) {
            return;
        }
        start = undefined;
        if (rectangle.isConnected) {
            const ids = scene.inRectangle(rectangle.getBoundingClientRect());
            rectangle.remove();
            const { multi } = studio.snapshot();
            if (multi) {
                studio.multi([...new Set([...multi, ...ids])]);
            }
            return;
        }
        const item = studio.selection;
        if (sculpting) {
            const edit = sculpting;
            sculpting = undefined;
            if (item === edit.item) {
                const hit = scene.pick({ x: event.clientX, z: event.clientY });
                if (hit) {
                    edit.hits.push(hit);
                }
                const next = sculptStroke(item.sketch, edit.stroke, item.parts);
                if (typeof next === 'string') {
                    studio.message(next);
                }
                else if (next.depth !== item.sketch.depth) {
                    studio.reshape(remapPull(item, next, edit.hits[0].face));
                }
                else if (next !== item.sketch) {
                    studio.paint(next);
                }
            }
            return;
        }
        if (stroke && item && studio.snapshot().partTool === stroke.tool) {
            extendStroke(stroke, event, scene);
            studio.partTool({ ...stroke.tool, blocks: computeFaceSelection(item, stroke.tool, stroke.hits) });
        }
        else if (!stroke && distance <= 4) {
            const view = studio.snapshot();
            if (view.tool === 'Orbit' && !view.target && !view.terrainTool && !view.partTool) {
                if (
                    lastTap && event.timeStamp - lastTap.timeStamp < 360 &&
                    Math.hypot(lastTap.clientX - event.clientX, lastTap.clientY - event.clientY) < 16 &&
                    studio.selection
                ) {
                    scene.focus(studio.selection);
                    lastTap = undefined;
                    return;
                }
                lastTap = event;
            }
            tap(event, scene, studio);
        }
        stroke = undefined;
    }, options);
    canvas.addEventListener('lostpointercapture', (event) => {
        if (contacts.delete(event.pointerId)) {
            rectangle.remove();
            start = undefined;
            stroke = undefined;
            sculpting = undefined;
        }
    }, options);
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        scene.orbit(0, 0, Math.exp(event.deltaY / 600));
    }, { ...options, passive: false });
    return () => {
        rectangle.remove();
        controller.abort();
    };
}
