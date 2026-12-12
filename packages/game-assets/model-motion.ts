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
}

export interface ModelMotionState extends MotionPhase {
    readonly fadeRemaining: number;
    readonly samples: readonly MotionSample[];
}

const fadeSeconds = 0.16;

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
        if (elapsedSeconds < remaining) {
            return advance(previous, { clip: oneShot, phase: phase + elapsedSeconds / duration }, elapsedSeconds);
        }
        previous = advance(previous, { clip: oneShot, phase: 1 }, remaining);
        elapsedSeconds -= remaining;
    }

    const continuing = previous?.clip === loop || (previous && isGait(previous.clip) && isGait(loop));
    const start = previous && continuing ? previous.phase : 0;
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
        return { clip, phase, fadeRemaining: 0, samples: [{ clip, phase, weight: 1 }] };
    }

    // One contribution per clip bounds interrupted fades even before any bone tracks are available.
    // Both gaits sample the same stride, so the outgoing foot keeps moving through the blend.
    const fadeRemaining = remaining - elapsedSeconds;
    const samples: MotionSample[] = [];
    let added = false;
    for (const sample of previous.samples) {
        const target = sample.clip === clip;
        const weight = sample.weight * (fadeRemaining / remaining) + (target ? elapsedSeconds / remaining : 0);
        if (weight > 0) {
            const synced = target || (isGait(sample.clip) && isGait(clip));
            samples.push({ clip: sample.clip, phase: synced ? phase : sample.phase, weight });
        }
        added ||= target;
    }
    if (!added && elapsedSeconds > 0) {
        samples.push({ clip, phase, weight: elapsedSeconds / remaining });
    }
    return { clip, phase, fadeRemaining, samples };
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
