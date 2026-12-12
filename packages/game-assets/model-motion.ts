export interface ModelMotion {
    readonly elapsedSeconds: number;
    /** Accepted horizontal movement in metres per second. */
    readonly speed: number;
    /** Supply only on the frame that starts the action. */
    readonly action?: 'Jump' | 'Land' | 'Interact';
}

type Loop = 'Idle' | 'Walk' | 'Run' | 'Orbit';
type Clip = Loop | NonNullable<ModelMotion['action']>;

interface MotionPhase {
    readonly clip: Clip;
    readonly phase: number;
}

interface MotionSample extends MotionPhase {
    readonly weight: number;
    readonly frozen: boolean;
}

export interface ModelMotionState extends MotionPhase {
    readonly fadeRemaining: number;
    readonly samples: readonly MotionSample[];
}

const fadeSeconds = 0.16;
// Allow roundoff from thousands of subdivisions of a clip, independent of the clip's duration.
const phaseTolerance = 1e-12;

/** Uses the same clock with prepared durations during download and decoded durations after attachment. */
export function computeModelMotion(
    previous: ModelMotionState | undefined,
    { elapsedSeconds, speed, action }: ModelMotion,
    durations: Readonly<Record<string, number>>
): ModelMotionState | undefined {
    const loop = durations.Orbit ? 'Orbit' : resolveLocomotion(speed);
    if (!durations[loop]) {
        return previous;
    }

    const active = previous && isAction(previous.clip) ? previous.clip : undefined;
    const pulse = action && durations[action] ? action : undefined;
    const oneShot = pulse ?? active;
    if (oneShot) {
        const phase = pulse ? 0 : previous?.phase ?? 0;
        const duration = durations[oneShot];
        const remaining = (1 - phase) * duration;
        if (remaining - elapsedSeconds > duration * phaseTolerance) {
            return advance(previous, { clip: oneShot, phase: phase + elapsedSeconds / duration }, elapsedSeconds);
        }
        previous = advance(previous, { clip: oneShot, phase: 1 }, remaining);
        elapsedSeconds = Math.max(0, elapsedSeconds - remaining);
    }

    const start = previous && sharesPhase(previous.clip, loop) ? previous.phase : 0;
    const rate = loop === 'Walk' ? speed / 1.5 : loop === 'Run' ? speed / 4 : 1;
    const phase = (start + elapsedSeconds * rate / durations[loop]) % 1;
    return advance(previous, { clip: loop, phase }, elapsedSeconds);
}

function advance(
    previous: ModelMotionState | undefined,
    { clip, phase }: MotionPhase,
    elapsedSeconds: number
): ModelMotionState {
    const remaining = previous?.clip === clip ? previous.fadeRemaining : fadeSeconds;
    if (!previous || elapsedSeconds >= remaining) {
        return { clip, phase, fadeRemaining: 0, samples: [{ clip, phase, weight: 1, frozen: false }] };
    }

    // Walk and Run share a live stride. Once interrupted by idle or an action the
    // outgoing stride has to stay frozen, even when the same gait starts again.
    const fadeRemaining = remaining - elapsedSeconds;
    const samples: MotionSample[] = [];
    let added = false;
    for (const sample of previous.samples) {
        const frozen = sample.frozen || !sharesPhase(sample.clip, clip);
        const target = !frozen && sample.clip === clip;
        const weight = sample.weight * (fadeRemaining / remaining) + (target ? elapsedSeconds / remaining : 0);
        if (weight > 0) {
            const next = { clip: sample.clip, phase: frozen ? sample.phase : phase, weight, frozen };
            if (frozen && !sample.frozen) {
                freezeSample(samples, next);
            }
            else {
                samples.push(next);
            }
        }
        added ||= target;
    }
    if (!added && elapsedSeconds > 0) {
        samples.push({ clip, phase, weight: elapsedSeconds / remaining, frozen: false });
    }
    return { clip, phase, fadeRemaining, samples };
}

// Keep the original outgoing pose and one interrupted restart per clip. Further
// rapid restarts merge into the latter instead of recording an unbounded history.
function freezeSample(samples: MotionSample[], next: MotionSample): void {
    const first = samples.findIndex((sample) => sample.clip === next.clip);
    const last = samples.findLastIndex((sample) => sample.clip === next.clip);
    if (first === last) {
        samples.push(next);
        return;
    }
    const earlier = samples[last];
    const weight = earlier.weight + next.weight;
    const phase = (earlier.phase * earlier.weight + next.phase * next.weight) / weight;
    samples[last] = { ...next, phase, weight };
}

function sharesPhase(from: Clip, to: Clip): boolean {
    return from === to || (isGait(from) && isGait(to));
}

function isGait(clip: Clip): boolean {
    return clip === 'Walk' || clip === 'Run';
}

function isAction(clip: Clip): clip is NonNullable<ModelMotion['action']> {
    return clip === 'Jump' || clip === 'Land' || clip === 'Interact';
}

function resolveLocomotion(speed: number): Loop {
    if (speed < 0.05) {
        return 'Idle';
    }
    return speed < 2.75 ? 'Walk' : 'Run';
}
