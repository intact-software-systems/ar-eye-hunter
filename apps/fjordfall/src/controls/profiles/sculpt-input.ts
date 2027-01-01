import {
    computeShapePatch,
    directionalGesture,
    type ShapeSettings
} from '../../drawing/sculpt/shape-patch.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { StudioView } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { shapeHint } from './patch-options.tsx';
import { canEditDrawing } from './spatial-drawing.tsx';
import {
    computeCanvasMotion,
    resolveGrab,
    toDrawingColumns,
    type CanvasPointer
} from './spatial-view.ts';
import { firstSurface, type Patch } from './use-patch.ts';

export interface SculptSession {
    readonly item: WorldObject;
    readonly studio: Studio;
    readonly source: StudioView['draftSource'];
    readonly settings: ShapeSettings;
    readonly viewing: boolean;
    readonly report: (feedback: SculptFeedback) => void;
}

export interface SculptFeedback {
    readonly hint: string;
    readonly preview?: WorldObject;
    readonly patch?: Patch;
    readonly cursor?: { readonly x: number; readonly y: number; };
    readonly issue?: string;
}

function computeSculptStep(pixels: number, previous: number, touch: boolean) {
    // Keep a two-pixel margin either side of a rounding boundary while a finger settles.
    if (touch && Math.abs(pixels - previous * 16) < 10) {
        return previous;
    }
    return Math.round(pixels / 16);
}

export class SculptInput {
    private readonly scene: FjordScene;
    private readonly canvas: HTMLCanvasElement;
    private readonly pointers = new Map<number, CanvasPointer>();
    private patch?: Patch;
    private contact?: CanvasPointer;
    private cursor?: { readonly x: number; readonly y: number; };
    private preview?: WorldObject;

    constructor(canvas: HTMLCanvasElement, scene: FjordScene) {
        this.canvas = canvas;
        this.scene = scene;
        scene.finishMotion();
    }

    private pick(x: number, y: number, rect: DOMRect): Patch | undefined {
        const hit = this.scene.pick({ x: rect.left + x, z: rect.top + y });
        if (hit) {
            return { hit, x, y, left: 100 * x / rect.width, top: 100 * y / rect.height, amount: 0, sideways: 0 };
        }
    }

    down(id: number, point: CanvasPointer, session: SculptSession) {
        this.interruptPatch(session);
        this.pointers.set(id, point);
        if (this.pointers.size !== 1 || session.viewing) {
            return;
        }
        this.scene.finishMotion();
        const { rect } = point;
        const patch = resolveGrab(point, ({ x, y }) => this.pick(x * rect.width, y * rect.height, rect));
        if (patch?.hit.id === session.item.id) {
            this.contact = point;
            this.update(patch, session);
        }
    }

    move(id: number, point: CanvasPointer, session: SculptSession) {
        const previous = this.pointers.get(id);
        if (!previous) {
            return;
        }
        this.pointers.set(id, point);
        const { patch, contact } = this;
        if (!patch || !contact) {
            const other = [...this.pointers.values()].find((p) => p !== point);
            const motion = computeCanvasMotion(previous, point, other);
            if (motion) {
                this.scene.orbit(-motion.dx * Math.PI, motion.dy * Math.PI, 1 / motion.scale);
            }
            return;
        }
        const touch = contact.pointerType === 'touch';
        const sideways = computeSculptStep(point.clientX - contact.clientX, patch.sideways, touch);
        const amount = computeSculptStep(contact.clientY - point.clientY, patch.amount, touch);
        this.update({ ...patch, sideways, amount }, session);
    }

    up(id: number, point: CanvasPointer, session: SculptSession) {
        if (!this.pointers.has(id)) {
            return;
        }
        this.move(id, point, session);
        this.contact = undefined;
        this.pointers.delete(id);
        if (!this.pointers.size) {
            this.finish(session);
        }
    }

    cancel(id: number, session: SculptSession) {
        if (this.pointers.has(id)) {
            this.interrupt(session);
        }
    }

    interrupt(session: SculptSession) {
        this.pointers.clear();
        this.interruptPatch(session);
    }

    private interruptPatch(session: SculptSession) {
        this.contact = undefined;
        if (this.preview) {
            this.scene.previewPatch(this.preview, session.item);
        }
        this.preview = undefined;
        this.cursor = undefined;
        this.patch = undefined;
        session.report({ hint: '' });
    }

    private update(change: Patch, session: SculptSession) {
        const { settings, item, source } = session;
        const { gesture } = settings;
        const minimum = ['Square off', 'Scarf', 'Recess'].includes(gesture) ? 0 : -4;
        const sideways = directionalGesture(gesture) ? Math.min(6, Math.max(-6, change.sideways)) : 0;
        const amount = Math.min(4, Math.max(minimum, change.amount));
        if (this.patch?.sideways === sideways && this.patch.amount === amount && this.patch.hit === change.hit) {
            return;
        }
        const patch = { ...change, sideways, amount };
        this.patch = patch;
        const modelPatch = { ...patch, sideways: toDrawingColumns(item, this.scene.angles.yaw, sideways) };
        const result = computeShapePatch(item, source, { ...settings, ...modelPatch });
        const preview = typeof result === 'string' || result === item ? undefined : result;
        if (this.preview !== preview) {
            this.scene.previewPatch(this.preview ?? item, preview ?? item);
            this.preview = preview;
        }
        const issue = typeof result === 'string' ? result : undefined;
        const hint = gesture === 'Scarf' ? 'Width ' + (1 + amount) : shapeHint(gesture, amount, sideways);
        session.report({ patch: modelPatch, hint, preview, issue });
    }

    private finish(session: SculptSession) {
        const { source, studio } = session;
        const next = this.preview;
        if (!next) {
            return;
        }
        if (!canEditDrawing(session, source)) {
            this.interrupt(session);
            session.report({ hint: '', issue: 'Drawing changed. Try again.' });
            return;
        }
        if (!studio.reshape(next)) {
            this.interrupt(session);
            if (!studio.snapshot().revision) {
                session.report({ hint: '', issue: studio.snapshot().notice || 'Could not reshape this drawing.' });
            }
            return;
        }
        this.preview = undefined;
        this.patch = undefined;
        this.cursor = undefined;
        session.report({ hint: '' });
    }

    keyboard(key: string, session: SculptSession, shift: boolean) {
        if (this.pointers.size) {
            return;
        }
        if (key === 'Enter' || key === ' ') {
            this.finish(session);
            return;
        }
        const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
        const dy = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
        const zoom = key === '+' ? 1 / 1.2 : key === '-' ? 1.2 : 1;
        if (session.viewing || zoom !== 1 || (!shift && dx && !directionalGesture(session.settings.gesture))) {
            this.interruptPatch(session);
            this.scene.orbit(-dx * .25, dy * .25, zoom);
            return;
        }
        this.scene.finishMotion();
        const rect = this.canvas.getBoundingClientRect();
        if (shift) {
            const step = Math.min(rect.width, rect.height) / 36;
            const from = this.cursor ?? this.patch ?? { x: rect.width / 2, y: rect.height / 2 };
            const x = Math.min(rect.width, Math.max(0, from.x + dx * step));
            const y = Math.min(rect.height, Math.max(0, from.y + dy * step));
            this.interruptPatch(session);
            this.cursor = { x, y };
            const patch = this.pick(x, y, rect);
            if (patch) {
                this.update(patch, session);
                return;
            }
            session.report({
                cursor: this.cursor,
                hint: 'Shift + arrows to aim'
            });
            return;
        }
        const target = this.patch ??
            (!this.cursor ? firstSurface(rect, (x, y, rect) => this.pick(x, y, rect)) : undefined);
        if (target) {
            this.update({ ...target, amount: target.amount - dy, sideways: target.sideways + dx }, session);
        }
        else {
            session.report({ hint: 'Shift + arrows to aim', cursor: this.cursor });
        }
    }
}
