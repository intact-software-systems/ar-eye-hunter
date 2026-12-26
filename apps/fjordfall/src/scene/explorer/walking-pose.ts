import type { Explorer } from '../../controls/explorer/explorer.ts';
import type { ExplorerResponse, sampleGesture } from './explorer-model.ts';

interface Stride {
    readonly time: number;
    readonly walking: boolean;
    readonly movement: Explorer['movement'];
    readonly hip: number;
    readonly context?: ExplorerResponse;
    readonly action: ReturnType<typeof sampleGesture>;
}

// Sample one stride for both sides of the body so the boot and opposite arm stay in phase.
export function walkingPose({ time, walking, movement, hip, context, action }: Stride) {
    const { weight, crouch, cheer, hop } = action;
    const moving = walking && !context?.riding && !context?.airborne;
    const glide = moving && movement === 'Glide';
    const bounce = moving && movement === 'Bounce';
    const phase = time * (context?.running ? 13 : bounce ? 10 : 7.5);
    const swing = moving && !glide ? Math.sin(phase) : 0;
    const brace = context?.riding ? .58 : context?.snow ? .25 : 0;
    const bend = crouch * .98 + (cheer - hop) * .9 + brace;
    const drop = (hip - 5) * (1 - Math.cos(bend));
    const gait = 1 - weight;
    const hover = 2 + Math.sin(time * (context?.running ? 5 : 3));
    const rise = (glide ? hover : bounce ? 3 * swing ** 2 : 0) * gait + 5 * hop;
    const armSwing = context?.running ? .98 : .55;
    const spread = context?.airborne ? 1.2 : context?.riding ? .65 : context?.running ? .24 : 0;
    const footSwing = context?.running ? .62 : .42;
    const footLift = moving && !glide ? (context?.running ? 3 : 1.4) : 0;
    const armSpread = glide ? 1.1 : bounce ? .3 : spread;
    return { moving, glide, phase, swing, brace, bend, drop, gait, rise, armSwing, armSpread, footSwing, footLift };
}
