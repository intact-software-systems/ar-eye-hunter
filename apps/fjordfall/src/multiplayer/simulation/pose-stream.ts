import type { PlayFrame } from '../../play/solo-play.ts';

export class PoseStream {
    private previous?: PlayFrame;
    private recoveryAt = -1;
    sample(frame: PlayFrame, viewers: readonly PlayFrame[]) {
        const previous = this.previous;
        this.previous = frame;
        if (!previous || previous.tick === frame.tick || frame.tick >= this.recoveryAt) {
            this.recoveryAt = frame.tick + 24;
            return { poses: frame.poses };
        }
        const retained: string[] = [];
        const poses = frame.poses.filter((pose) => {
            if (
                viewers.some(({ camera, occupied }) =>
                    occupied === pose.id || Math.hypot(camera.x - pose.x, camera.z - pose.z) < 24
                )
            ) {
                return true;
            }
            const old = previous.poses.find((other) => other.id === pose.id);
            if (
                !old || old.lit !== pose.lit || old.y !== pose.y || pose.animations.length || old.animations.length ||
                Math.hypot(old.x - pose.x, old.z - pose.z) > 2
            ) {
                return true;
            }
            retained.push(pose.id);
            return false;
        });
        return { poses, retained: retained.length ? retained : undefined };
    }
}
export function recoverFrame(previous: PlayFrame | undefined, frame: PlayFrame, retained?: readonly string[]) {
    if (previous && previous.tick > frame.tick) {
        return;
    }
    if (!retained?.length) {
        return frame;
    }
    if (!previous || frame.poses.length + retained.length > 64) {
        return;
    }
    const poses = [...frame.poses];
    for (const id of retained) {
        const pose = previous.poses.find((p) => p.id === id);
        if (!pose || poses.some((p) => p.id === id)) {
            return;
        }
        poses.push(pose);
    }
    return { ...frame, poses };
}
