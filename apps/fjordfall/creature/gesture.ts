import type { Point } from './clay.ts';

export interface Drag {
    hold?(): Drag;
    move(point: Point): void;
    end(point: Point, moved: boolean): void;
}

export interface CanvasActions {
    begin(point: Point, grip: boolean): Drag;
    turn(dx: number, dy: number, zoom: number): void;
    cancel(): void;
}

function midpoint(a: Point, b: Point) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
function distance(a: Point, b: Point) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

export class Gestures {
    private readonly active = new Map<number, Point>();
    private start?: Point;
    private moving = false;
    private drag?: Drag;
    private waiting?: ReturnType<typeof setTimeout>;
    private readonly actions: CanvasActions;
    constructor(actions: CanvasActions) {
        this.actions = actions;
    }

    down(id: number, point: Point, grip: boolean) {
        this.active.set(id, point);
        if (this.active.size === 1) {
            this.moving = false;
            this.start = point;
            this.drag = this.actions.begin(point, grip);
            if (this.drag.hold && id >= 0) {
                this.waiting = setTimeout(() => this.hold(), 420);
            }
        }
        else if (this.drag) {
            clearTimeout(this.waiting);
            this.drag = undefined;
            this.actions.cancel();
        }
    }

    hold() {
        if (this.drag?.hold && !this.moving) {
            this.drag = this.drag.hold();
        }
    }

    move(id: number, point: Point) {
        const previous = this.active.get(id);
        if (!previous || (previous.x === point.x && previous.y === point.y)) {
            return;
        }
        this.active.set(id, point);
        if (this.active.size === 2) {
            const other = Array.from(this.active).find(([key]) => key !== id)![1];
            const before = midpoint(previous, other);
            const after = midpoint(point, other);
            const zoom = Math.max(distance(point, other), 10) / Math.max(distance(previous, other), 10);
            this.actions.turn(after.x - before.x, after.y - before.y, zoom);
        }
        else if (this.drag && this.start) {
            this.moving ||= distance(point, this.start) > 5;
            if (this.moving) {
                clearTimeout(this.waiting);
                this.drag.move(point);
            }
        }
    }

    up(id: number, point: Point) {
        if (!this.active.has(id)) {
            return;
        }
        this.move(id, point);
        clearTimeout(this.waiting);
        this.active.delete(id);
        const drag = this.drag;
        this.drag = undefined;
        drag?.end(point, this.moving);
    }

    cancel() {
        clearTimeout(this.waiting);
        this.active.clear();
        this.drag = undefined;
        this.actions.cancel();
    }
    get contacts() {
        return this.active.keys();
    }
    get busy() {
        return this.active.size > 0;
    }
    has(id: number) {
        return this.active.has(id);
    }
}
