export type Action = 'Jump' | 'Land' | 'Interact';
export type Loop = 'Idle' | 'Walk' | 'Run' | 'Orbit';
export type Clip = Loop | Action;

export interface StrideDirection {
    readonly right: number;
    readonly forward: number;
}

interface MotionPhase {
    readonly clip: Clip;
    readonly phase: number;
}

export interface MotionSample extends MotionPhase {
    readonly weight: number;
    readonly frozen: boolean;
}

export interface MotionBlend extends MotionPhase {
    readonly fadeRemaining: number;
    readonly samples: readonly MotionSample[];
}

export interface Interaction {
    readonly phase: number | undefined;
    readonly fadeRemaining: number;
    readonly samples: readonly MotionSample[];
}

interface InteractionStep {
    readonly phase: number | undefined;
    readonly interrupted: boolean;
    readonly elapsedSeconds: number;
    readonly duration: number;
}

const forward: StrideDirection = { right: 0, forward: 1 };
const fadeSeconds = 0.16;

export function advance(
    previous: MotionBlend | undefined,
    { clip, phase, restart = false }: MotionPhase & { readonly restart?: boolean; },
    elapsedSeconds: number
): MotionBlend {
    const remaining = !restart && previous?.clip === clip ? previous.fadeRemaining : fadeSeconds;
    if (!previous || elapsedSeconds >= remaining) {
        return { clip, phase, fadeRemaining: 0, samples: [{ clip, phase, weight: 1, frozen: false }] };
    }

    // Walk and Run share a live stride. Once interrupted by idle or an action the
    // outgoing stride has to stay frozen, even when the same gait starts again.
    const fadeRemaining = remaining - elapsedSeconds;
    const samples: MotionSample[] = [];
    let added = false;
    for (const sample of previous.samples) {
        const frozen = restart || sample.frozen || !sharesPhase(sample.clip, clip);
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

export function blendInteraction(
    previous: Interaction | undefined,
    { phase, interrupted, elapsedSeconds, duration }: InteractionStep
): Interaction | undefined {
    const samples: MotionSample[] = [];
    const remaining = interrupted ? fadeSeconds : previous?.fadeRemaining ?? 0;
    const fadeRemaining = Math.max(0, remaining - elapsedSeconds);
    // Keep an interrupted hand pose while its replacement fades in, even on a zero-time pulse.
    if (previous && fadeRemaining > 0) {
        for (const sample of previous.samples) {
            if (sample.frozen || interrupted) {
                freezeSample(samples, { ...sample, frozen: true, weight: sample.weight * fadeRemaining / remaining });
            }
        }
    }
    if (phase === undefined) {
        return samples.length ? { phase: undefined, samples, fadeRemaining } : undefined;
    }
    const weight = Math.min(1, Math.min(phase, 1 - phase) * duration / fadeSeconds);
    if (weight > 0) {
        samples.push({ clip: 'Interact', phase, weight, frozen: false });
    }
    return { phase, samples, fadeRemaining };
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

export function sharesPhase(from: Clip, to: Clip): boolean {
    return from === to || (isGait(from) && isGait(to));
}

export function isGait(clip: Clip): boolean {
    return clip === 'Walk' || clip === 'Run';
}

/** Blend vectors across the angle seam. A reversal briefly shortens the step. */
export function computeStrideDirection(
    previous: StrideDirection | undefined,
    direction: number | undefined,
    elapsedSeconds: number
): StrideDirection {
    if (previous && elapsedSeconds === 0) {
        return previous;
    }
    const target = direction ? { right: Math.sin(direction), forward: Math.cos(direction) } : forward;
    if (!previous || previous === target) {
        return target;
    }
    const x = target.right - previous.right;
    const z = target.forward - previous.forward;
    const distance = Math.hypot(x, z);
    const step = 2 * elapsedSeconds / fadeSeconds;
    if (distance <= step) {
        return target;
    }
    return { right: previous.right + x * step / distance, forward: previous.forward + z * step / distance };
}
