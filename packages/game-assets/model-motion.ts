import type { SceneModel } from './scene-models.ts';

export interface ModelMotion {
    readonly elapsedSeconds: number;
    /** Accepted horizontal movement in metres per second. */
    readonly speed: number;
    /** Supply only on the frame that starts the action. */
    readonly action?: 'Jump' | 'Land' | 'Interact';
}

/** Bound the history while a model downloads, retaining the action clock and the latest loop transition. */
export class PendingModelMotion {
    private readonly history: ModelMotion[] = [];

    record(motion: ModelMotion, clipSeconds: Readonly<Record<string, number>>): void {
        const history = this.history;
        const previous = history.at(-1);
        if (previous && !motion.action) {
            const combined = combineMotion(previous, motion, clipSeconds);
            if (combined) {
                history[history.length - 1] = combined;
                return;
            }
        }
        history.push(motion);
        if (history.length > 3) {
            history.shift();
        }
    }

    applyTo(model: SceneModel): void {
        const latest = this.history.pop();
        for (const motion of this.history) {
            model.update(motion, Infinity);
        }
        this.history.length = 0;
        model.update(latest ?? { elapsedSeconds: 0, speed: 0 });
    }
}

function combineMotion(
    previous: ModelMotion,
    motion: ModelMotion,
    clipSeconds: Readonly<Record<string, number>>
): ModelMotion | undefined {
    const elapsedSeconds = previous.elapsedSeconds + motion.elapsedSeconds;
    if (previous.action) {
        // Only the frame crossing the action boundary contributes speed to the next loop.
        return previous.elapsedSeconds < clipSeconds[previous.action]
            ? { action: previous.action, speed: motion.speed, elapsedSeconds }
            : undefined;
    }
    if (resolveLocomotion(previous.speed) !== resolveLocomotion(motion.speed)) {
        return undefined;
    }
    const distance = previous.elapsedSeconds * previous.speed + motion.elapsedSeconds * motion.speed;
    return elapsedSeconds ? { elapsedSeconds, speed: distance / elapsedSeconds } : motion;
}

export function resolveLocomotion(speed: number): string {
    if (speed < 0.05) {
        return 'Idle';
    }
    return speed < 2.75 ? 'Walk' : 'Run';
}
