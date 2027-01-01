import { computeSolidDragEnd } from '../../drawing/sculpt/space/compute-solid-pull.ts';
import type { PullShape, SpatialStroke } from '../../drawing/sculpt/space/spatial-stroke.ts';
import type { SpatialStage } from './spatial-stage.ts';
import {
    computeCanvasMotion,
    type CanvasPoint,
    type CanvasPointer,
    type DrawingPlane
} from './spatial-view.ts';

export interface DrawingSession {
    readonly mode: SpatialStroke['tool'] | 'Turn';
    readonly shape: PullShape;
    readonly item: SpatialStroke['item'];
    readonly ink: number;
    readonly busy: (active: boolean) => void;
    readonly report: (message: string) => void;
    readonly finish: (stroke: SpatialStroke) => void;
}

type ActiveStroke = SpatialStroke & {
    readonly points: number[];
    readonly guide: DrawingPlane;
    lastSample: number;
};

const edge = 'Edge reached. Turn the model or start closer to the middle.';
const zoomByKey = new Map([['+', 1.2], ['-', 1 / 1.2]]);

export class SpatialInput {
    private readonly stage: SpatialStage;
    private readonly pointers = new Map<number, CanvasPointer>();
    private gesture: 'orbit' | 'pending-pull' | 'draw' = 'draw';
    private stroke?: ActiveStroke;
    private keyPoint?: CanvasPoint;
    private seekingPaint = false;

    constructor(stage: SpatialStage) {
        this.stage = stage;
    }

    private begin(point: CanvasPoint | CanvasPointer, session: DrawingSession) {
        session.report('');
        const { mode, item, ink } = session;
        if (mode === 'Turn') {
            return;
        }
        const guide = this.stage.view.start(point, item.sketch.depth, mode === 'Pull' ? session.shape : mode);
        if (guide && 'address' in guide) {
            this.stroke = {
                points: [guide.start],
                item,
                tool: 'Pull',
                shape: session.shape,
                pointerType: 'pointerType' in point ? point.pointerType : undefined,
                guide,
                lastSample: guide.start,
                address: guide.address,
                backRoom: guide.backRoom
            };
            return;
        }
        if (mode === 'Pull') {
            return;
        }
        if (!guide) {
            session.report(edge);
            return;
        }
        this.stroke = {
            points: [guide.start],
            lastSample: guide.start,
            item,
            ink,
            tool: mode,
            guide,
            backRoom: guide.backRoom
        };
        this.extend(point, session);
        if (this.stroke.points.length === 1) {
            this.stage.trace(this.stroke);
        }
    }

    private extend(point: CanvasPoint, session: DrawingSession) {
        const stroke = this.stroke;
        if (!stroke) {
            return;
        }
        const cell = this.stage.view.project(point, stroke.guide);
        if (cell === undefined) {
            if (stroke.tool === 'Pull') {
                this.stroke = undefined;
                this.stage.clear();
            }
            session.report(edge);
            return;
        }
        if (stroke.lastSample === cell) {
            return;
        }
        stroke.lastSample = cell;
        if (stroke.tool === 'Pull' && stroke.shape !== 'Curl') {
            const { end, hint } = computeSolidDragEnd({
                start: stroke.guide.start,
                previous: stroke.points[1],
                end: cell,
                pointerType: stroke.pointerType
            });
            stroke.points[1] = end;
            session.report(this.stage.trace(stroke) ?? hint);
            return;
        }
        stroke.points.push(cell);
        this.stage.trace(stroke);
    }

    private release(session: DrawingSession) {
        const stroke = this.stroke;
        this.interrupt(session);
        if (stroke && (stroke.tool !== 'Pull' || stroke.points.length > 1)) {
            session.finish(stroke);
        }
    }

    interrupt(session: DrawingSession) {
        if (this.keyPoint) {
            session.report('');
        }
        this.seekingPaint = false;
        this.pointers.clear();
        this.stroke = undefined;
        this.keyPoint = undefined;
        session.busy(false);
        this.stage.clear();
    }

    down(id: number, point: CanvasPointer, session: DrawingSession) {
        if (this.keyPoint) {
            this.interrupt(session);
        }
        this.pointers.set(id, point);
        session.busy(true);
        this.gesture = ['Turn', 'Pull'].includes(session.mode) ? 'orbit' : 'draw';
        if (this.pointers.size > 1) {
            // A second finger changes the whole gesture into a camera gesture.
            this.stroke = undefined;
            this.stage.clear();
            return;
        }
        this.begin(point, session);
        if (this.stroke?.tool === 'Pull') {
            this.gesture = 'pending-pull';
        }
    }

    move(id: number, point: CanvasPointer, session: DrawingSession) {
        const previous = this.pointers.get(id);
        if (!previous) {
            return;
        }
        // Keep the original contact until the drag clears tap jitter, even when one pixel spans several cells.
        if (this.gesture === 'pending-pull') {
            if (withinTapDistance(previous, point)) {
                return;
            }
            this.gesture = 'draw';
        }
        this.pointers.set(id, point);
        if (this.stroke) {
            this.extend(point, session);
            return;
        }
        const other = [...this.pointers.values()].find((p) => p !== point);
        const motion = computeCanvasMotion(previous, point, other);
        if (motion && (other || this.gesture === 'orbit')) {
            this.stage.turn(motion.dx, motion.dy, motion.scale);
        }
    }

    up(id: number, point: CanvasPointer, session: DrawingSession) {
        if (!this.pointers.has(id)) {
            return;
        }
        this.move(id, point, session);
        this.pointers.delete(id);
        if (!this.pointers.size) {
            this.release(session);
        }
    }

    cancel(id: number, session: DrawingSession) {
        if (this.pointers.has(id)) {
            this.interrupt(session);
        }
    }

    keyboard(key: string, session: DrawingSession) {
        if (this.pointers.size) {
            return;
        }
        const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
        const dy = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
        const zoom = zoomByKey.get(key) ?? 1;
        if (session.mode === 'Turn' || zoom !== 1) {
            this.stage.turn(dx / 12, dy / 12, zoom);
            return;
        }
        if (this.keyPoint && ['Enter', ' '].includes(key)) {
            this.release(session);
            return;
        }
        if (!this.keyPoint) {
            this.keyPoint = { x: .5, y: .5 };
            session.busy(true);
            this.begin(this.keyPoint, session);
            this.seekingPaint = session.mode === 'Pull' && !this.stroke;
        }
        const step = this.stage.view.step();
        this.keyPoint = {
            x: this.keyPoint.x + dx * step.x,
            y: this.keyPoint.y + dy * step.y
        };
        if (!this.seekingPaint) {
            this.extend(this.keyPoint, session);
            return;
        }
        this.begin(this.keyPoint, session);
        this.seekingPaint = !this.stroke;
        session.report(
            this.seekingPaint
                ? 'Use arrows to find paint. Enter to reset.'
                : 'On paint. Use arrows to pull, Enter to finish.'
        );
    }
}

function withinTapDistance(previous: CanvasPointer, point: CanvasPointer) {
    const pullThresholdPixels = previous.pointerType === 'touch' ? 8 : 4;
    return Math.hypot(point.clientX - previous.clientX, point.clientY - previous.clientY) < pullThresholdPixels;
}
