import type { Point3 } from '../creature/clay.ts';
import { ClayVolume } from './clay-volume.ts';

export class ClayDrag {
    private committed = new ClayVolume();
    private grab?: { action: 'pull' | 'bend'; from: Point3; };
    private preview?: ClayVolume;

    begin(action: 'pull' | 'bend', from: Point3) {
        this.cancel();
        this.grab = { action, from: { ...from } };
    }

    move(to: Point3) {
        if (!this.grab) {
            return false;
        }
        const candidate = new ClayVolume(this.committed);
        const { action, from } = this.grab;
        this.preview = candidate[action](from, to) ? candidate : undefined;
        return this.preview !== undefined;
    }

    sample(point: Point3) {
        return (this.preview ?? this.committed).sample(point);
    }

    surface() {
        return (this.preview ?? this.committed).surface();
    }

    release() {
        const final = this.preview;
        this.cancel();
        if (!final) {
            return false;
        }
        this.committed = final;
        return true;
    }

    cancel() {
        this.preview = undefined;
        this.grab = undefined;
    }

    undo() {
        if (this.grab) {
            this.cancel();
            return true;
        }
        return this.committed.undo();
    }
}
