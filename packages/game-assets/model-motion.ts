import {
    advance,
    blendInteraction,
    computeStrideDirection,
    sharesPhase,
    type Action,
    type Clip,
    type Interaction,
    type Loop,
    type MotionBlend,
    type StrideDirection
} from './model-blend.ts';

export interface ModelTarget {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

interface GroundOffsets {
    readonly left: number;
    readonly right: number;
}

interface PoseTargets {
    /** Aim Grip.R in model-local metres (+X right, +Y up, +Z forward). Omit to clear. */
    readonly reach?: ModelTarget;
    /** Look toward a model-local point within 60° yaw and 36° pitch of the chest. */
    readonly gaze?: ModelTarget;
}

export interface ModelMotion extends PoseTargets {
    readonly elapsedSeconds: number;
    /** Accepted horizontal movement in metres per second. */
    readonly speed: number;
    /** Signed travel radians relative to facing. Positive is right. Omit for forward. */
    readonly direction?: number;
    /**
     * Level support heights for Foot.L and Foot.R in model metres above the authored floor.
     * Explorer steps saturate at ±0.15 m. A drop lowers only the visual pelvis and its children.
     * Omit to clear. Invalid pairs, jumps and landings leave the stride unadjusted.
     */
    readonly ground?: GroundOffsets;
    /** Supply only on the frame that starts the action. */
    readonly action?: Action;
}

export interface InteractionMarker {
    readonly count: number;
    /** Fraction through the second half of the active action, or absent outside it. */
    readonly progress: number | undefined;
}

export interface ModelMotionState extends MotionBlend, PoseTargets {
    readonly stride: StrideDirection;
    readonly ground?: GroundOffsets;
    readonly marker: InteractionMarker;
    readonly interaction?: Interaction;
}

interface ModelDisplacement {
    readonly deltaX: number;
    readonly deltaZ: number;
    readonly facing: number;
    readonly elapsedSeconds: number;
}

interface Rig {
    readonly durations: Readonly<Record<string, number>>;
    readonly layered: boolean;
}

// Allow roundoff from thousands of subdivisions of a clip, independent of the clip's duration.
const phaseTolerance = 1e-12;
const midpoint = 0.5 - phaseTolerance;
const initialMarker: InteractionMarker = { count: 0, progress: undefined };

/** Local +Z is forward in both games. Displacement and facing refer to the same accepted frame. */
export function computeModelTravel(
    { deltaX, deltaZ, facing, elapsedSeconds }: ModelDisplacement
): Pick<ModelMotion, 'speed' | 'direction'> {
    const speed = elapsedSeconds > 0 ? Math.hypot(deltaX, deltaZ) / elapsedSeconds : 0;
    return { speed, direction: speed ? Math.atan2(deltaX, deltaZ) - facing : undefined };
}

/** Uses prepared durations during download and decoded durations after attachment. */
export function computeModelMotion(
    previous: ModelMotionState | undefined,
    motion: ModelMotion,
    { durations, layered }: Rig
): ModelMotionState | undefined {
    const loop = durations.Orbit ? 'Orbit' : resolveLocomotion(motion.speed);
    if (!durations[loop]) {
        return previous;
    }
    let action = motion.action && durations[motion.action] ? motion.action : undefined;
    if (action === 'Interact' && !canStartInteraction(previous?.clip)) {
        action = undefined;
    }
    const gesture = layered && action === 'Interact';
    const body = advanceBody(previous, { ...motion, action: gesture ? undefined : action, loop }, durations);
    const interaction = gesture || previous?.interaction
        ? advanceInteraction(previous?.interaction, { ...motion, action }, durations.Interact)
        : undefined;
    const phase = body.clip === 'Interact' ? body.phase : interaction?.phase;
    const marker = computeInteractionMarker(previous, action, phase);
    const stride = computeStrideDirection(previous?.stride, motion.direction, motion.elapsedSeconds);
    return { ...body, interaction, marker, stride, ground: motion.ground, reach: motion.reach, gaze: motion.gaze };
}

function computeInteractionMarker(
    previous: ModelMotionState | undefined,
    action: Action | undefined,
    phase: number | undefined
): InteractionMarker {
    const marker = previous?.marker ?? initialMarker;
    const continuing = previous?.clip === 'Interact' || previous?.interaction?.phase !== undefined;
    const pending = action === 'Interact' || (!action && continuing && marker.progress === undefined);
    // A single step can finish the entire action, leaving no live sample at its midpoint.
    const reached = phase === undefined || phase >= midpoint;
    const crossed = pending && reached;
    const progress = reached && phase !== undefined ? Math.max(0, phase * 2 - 1) : undefined;
    return !crossed && progress === marker.progress ? marker : { count: marker.count + Number(crossed), progress };
}

function advanceInteraction(
    previous: Interaction | undefined,
    { action, elapsedSeconds }: ModelMotion,
    duration: number
): Interaction | undefined {
    const start = action === 'Interact' ? 0 : action ? undefined : previous?.phase;
    const phase = start === undefined ? undefined : start + elapsedSeconds / duration;
    const activePhase = phase !== undefined && phase < 1 - phaseTolerance ? phase : undefined;
    return blendInteraction(previous, { phase: activePhase, interrupted: !!action, elapsedSeconds, duration });
}

function advanceBody(
    previous: MotionBlend | undefined,
    { elapsedSeconds, speed, action, loop }: ModelMotion & { readonly loop: Loop; },
    durations: Readonly<Record<string, number>>
): MotionBlend {
    const active = isAction(previous?.clip) ? previous.clip : undefined;
    const oneShot = action ?? active;
    if (oneShot) {
        const phase = action ? 0 : previous?.phase ?? 0;
        const duration = durations[oneShot];
        const remaining = (1 - phase) * duration;
        if (remaining - elapsedSeconds > duration * phaseTolerance) {
            const restart = action === 'Interact' && active === action;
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

export function canStartInteraction(baseClip: Clip | undefined): boolean {
    return baseClip !== 'Jump' && baseClip !== 'Land';
}

export function resolveLocomotion(speed: number): Loop {
    if (speed < 0.05) {
        return 'Idle';
    }
    return speed < 2.75 ? 'Walk' : 'Run';
}
