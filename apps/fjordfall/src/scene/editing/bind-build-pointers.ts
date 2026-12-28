import type { RoomPointers } from '../../multiplayer/pointers/room-pointers.ts';
import type { Studio } from '../../world/studio.ts';
import type { FjordScene } from '../fjord-scene.ts';

export function bindBuildPointers(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const room = studio.room;
    if (!room || room.offline) {
        return;
    }
    let frame = 0;
    const redraw = () => {
        frame = 0;
        const { selected } = studio.snapshot();
        const count = scene.showPointers(room.pointers.faces().filter((face) => face.id === selected));
        if (count) {
            canvas.setAttribute(
                'aria-description',
                count === 1
                    ? 'A ring marks the face your friend is working on.'
                    : 'Rings mark the faces your friends are working on.'
            );
        }
        else {
            canvas.removeAttribute('aria-description');
        }
    };
    const stop = room.pointers.subscribe(() => {
        frame ||= requestAnimationFrame(redraw);
    });
    if (room.pointers.faces().length) {
        redraw();
    }
    return () => {
        stop();
        cancelAnimationFrame(frame);
        if (canvas.hasAttribute('aria-description')) {
            canvas.removeAttribute('aria-description');
            scene.showPointers([]);
        }
    };
}

interface BuildAimStudio extends Pick<Studio, 'snapshot'> {
    readonly room?: {
        readonly offline: boolean;
        readonly pointers: Pick<RoomPointers, 'pointFace'>;
        readonly edits: { readonly saving: boolean; };
    };
}

export function bindBuildAim(
    canvas: Pick<HTMLCanvasElement, 'addEventListener'>,
    scene: Pick<FjordScene, 'pick'>,
    studio: BuildAimStudio
) {
    const room = studio.room;
    if (!room || room.offline) {
        return;
    }
    const { pointers } = room;
    const controller = new AbortController();
    const { signal } = controller;
    const aim = new BuildAim(scene, studio, pointers);
    canvas.addEventListener('pointermove', (event) => aim.move(event), { signal });
    canvas.addEventListener('pointerdown', (event) => aim.press(event), { signal });
    canvas.addEventListener('pointerup', (event) => aim.release(event), { signal });
    canvas.addEventListener('lostpointercapture', (event) => aim.lost(event), { signal });
    canvas.addEventListener('pointerleave', (event) => {
        if (event.pointerType !== 'touch') {
            aim.clear();
        }
    }, { signal });
    canvas.addEventListener('pointercancel', () => aim.clear(), { signal });
    canvas.addEventListener('wheel', () => aim.clear(), { signal });
    document.addEventListener('visibilitychange', () => aim.clear(), { signal });
    return () => {
        controller.abort();
        aim.clear();
    };
}

class BuildAim {
    private active = false;
    private drawing: number | undefined;
    private pending: PointerEvent | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly scene: Pick<FjordScene, 'pick'>;
    private readonly studio: BuildAimStudio;
    private readonly pointers: Pick<RoomPointers, 'pointFace'>;

    constructor(scene: Pick<FjordScene, 'pick'>, studio: BuildAimStudio, pointers: Pick<RoomPointers, 'pointFace'>) {
        this.scene = scene;
        this.studio = studio;
        this.pointers = pointers;
    }

    private stopMovement() {
        this.drawing = undefined;
        clearTimeout(this.timer);
        this.timer = undefined;
        this.pending = undefined;
    }

    clear() {
        this.stopMovement();
        this.point(undefined);
    }

    private point(event: PointerEvent | undefined) {
        const hit = event && pickBuildFace(event, this.scene, this.studio);
        if (hit || this.active) {
            this.pointers.pointFace(hit ?? false);
        }
        this.active = !!hit;
    }

    move(event: PointerEvent) {
        if ((event.buttons || event.pointerType === 'touch') && event.pointerId !== this.drawing) {
            return;
        }
        this.pending = event;
        this.timer ??= setTimeout(() => {
            this.timer = undefined;
            this.point(this.pending);
            this.pending = undefined;
        }, 50);
    }

    press(event: PointerEvent) {
        this.stopMovement();
        this.point(event.button === 0 && event.isPrimary ? event : undefined);
        if (this.active && this.studio.snapshot().dragBrush) {
            this.drawing = event.pointerId;
        }
    }

    release(event: PointerEvent) {
        if (this.drawing === event.pointerId) {
            this.stopMovement();
        }
    }

    lost(event: PointerEvent) {
        if (this.drawing === event.pointerId) {
            this.clear();
        }
    }
}

function pickBuildFace(event: PointerEvent, scene: Pick<FjordScene, 'pick'>, studio: BuildAimStudio) {
    const view = studio.snapshot();
    const { tool, selected } = view;
    if (
        event.shiftKey || view.mode !== 'Build' || !selected || view.pending || view.testing ||
        view.target || view.multi || view.partTool || view.terrainTool || studio.room?.edits.saving ||
        (tool !== 'Paint' && tool !== 'Add' && tool !== 'Remove')
    ) {
        return;
    }
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    return hit?.id === selected ? hit : undefined;
}
