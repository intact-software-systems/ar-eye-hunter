import {
    advance,
    fadeSeconds,
    freezeSample,
    sharesPhase,
    type Action,
    type Clip,
    type Loop,
    type MotionBlend,
    type MotionSample
} from './model-blend.ts';

export interface ModelMotion {
    readonly elapsedSeconds: number;
    /** Accepted horizontal movement in metres per second. */
    readonly speed: number;
    /** Supply only on the frame that starts the action. */
    readonly action?: Action;
}

interface Interaction {
    readonly phase: number | undefined;
    readonly fadeRemaining: number;
    readonly samples: readonly MotionSample[];
}

export interface ModelMotionState extends MotionBlend {
    readonly interaction?: Interaction;
}

interface Rig {
    readonly durations: Readonly<Record<string, number>>;
    readonly layered: boolean;
}

// Allow roundoff from thousands of subdivisions of a clip, independent of the clip's duration.
const phaseTolerance = 1e-12;

/** Uses prepared durations during download and decoded durations after attachment. */
export function computeModelMotion(
    previous: ModelMotionState | undefined,
    motion: ModelMotion,
    { durations, layered }: Rig
): ModelMotionState | undefined {
    let action = motion.action;
    if (action === 'Interact' && (previous?.clip === 'Jump' || previous?.clip === 'Land')) {
        action = undefined;
    }
    const gesture = layered && action === 'Interact';
    const body = advanceBody(previous, { ...motion, action: gesture ? undefined : action }, durations);
    if (!body || (!gesture && !previous?.interaction)) {
        return body;
    }
    const interaction = advanceInteraction(previous?.interaction, { ...motion, action }, durations.Interact);
    return { ...body, interaction };
}

function advanceInteraction(
    previous: Interaction | undefined,
    { action, elapsedSeconds }: ModelMotion,
    duration: number
): Interaction | undefined {
    const samples: MotionSample[] = [];
    const remaining = action ? fadeSeconds : previous?.fadeRemaining ?? 0;
    const fadeRemaining = Math.max(0, remaining - elapsedSeconds);
    // Keep an interrupted hand pose while its replacement fades in, even on a zero-time pulse.
    if (previous && fadeRemaining > 0) {
        for (const sample of previous.samples) {
            if (sample.frozen || action) {
                freezeSample(samples, { ...sample, frozen: true, weight: sample.weight * fadeRemaining / remaining });
            }
        }
    }
    const start = action === 'Interact' ? 0 : action ? undefined : previous?.phase;
    const phase = start === undefined ? undefined : start + elapsedSeconds / duration;
    if (phase === undefined || phase >= 1 - phaseTolerance) {
        return samples.length ? { phase: undefined, samples, fadeRemaining } : undefined;
    }
    const weight = Math.min(1, Math.min(phase, 1 - phase) * duration / fadeSeconds);
    if (weight > 0) {
        samples.push({ clip: 'Interact', phase, weight, frozen: false });
    }
    return { phase, samples, fadeRemaining };
}

function advanceBody(
    previous: MotionBlend | undefined,
    { elapsedSeconds, speed, action }: ModelMotion,
    durations: Readonly<Record<string, number>>
): MotionBlend | undefined {
    const loop = durations.Orbit ? 'Orbit' : resolveLocomotion(speed);
    if (!durations[loop]) {
        return previous;
    }

    const active = isAction(previous?.clip) ? previous.clip : undefined;
    const pulse = action && durations[action] ? action : undefined;
    const oneShot = pulse ?? active;
    if (oneShot) {
        const phase = pulse ? 0 : previous?.phase ?? 0;
        const duration = durations[oneShot];
        const remaining = (1 - phase) * duration;
        if (remaining - elapsedSeconds > duration * phaseTolerance) {
            const restart = pulse === 'Interact' && active === pulse;
            return advance(
                previous,
                { clip: oneShot, phase: phase + elapsedSeconds / duration, restart },
                elapsedSeconds
            );
        }
        previous = advance(previous, { clip: oneShot, phase: 1 }, remaining);
        elapsedSeconds = Math.max(0, elapsedSeconds - remaining);
    }

    const start = previous && sharesPhase(previous.clip, loop) ? previous.phase : 0;
    const rate = loop === 'Walk' ? speed / 1.5 : loop === 'Run' ? speed / 4 : 1;
    const phase = (start + elapsedSeconds * rate / durations[loop]) % 1;
    return advance(previous, { clip: loop, phase }, elapsedSeconds);
}

function isAction(clip: Clip | undefined): clip is Action {
    return clip === 'Jump' || clip === 'Land' || clip === 'Interact';
}

function resolveLocomotion(speed: number): Loop {
    if (speed < 0.05) {
        return 'Idle';
    }
    return speed < 2.75 ? 'Walk' : 'Run';
}
