import { lagoonLantern } from '../../../home/lagoon.ts';
import type { PlayFrame } from '../../../play/solo-play.ts';
import type { PlayerInput } from '../../input/player-input.ts';
import type { Playback } from '../../use-play-session.ts';
import type { ReunionView } from './create-reunion-view.ts';

interface FrameStep {
    readonly frame: PlayFrame | undefined;
    readonly presented: PlayFrame | undefined;
    readonly travel: boolean;
    readonly manual: boolean;
}

interface FrameInput {
    readonly playback: Playback;
    readonly seconds: number;
    readonly driving: boolean;
    readonly reunion: ReunionView | undefined;
}
export function advanceFrame({ playback, seconds, driving, reunion }: FrameInput): FrameStep {
    const { session, play, sandbox, motion } = playback;
    const { studio, input, scene, demo } = session;
    const travel = input.takeTravel();
    const raw = input.sample(driving, scene.aspect);
    const cancel = input.takeControl() || travel;
    const sample = reunion ? reunion.sample(raw, cancel) : raw;
    if (sandbox?.watchingRelease && (cancel || motion?.matches)) {
        sandbox.stopWatchingRelease();
    }

    const view = demo && input.view && input.view !== 'Fly' && input.view.mode === 'Become'
        ? { ...input.view, landmark: lagoonLantern }
        : input.view;
    const frame = play ? play.advance(seconds, sample, view) : studio.room?.play?.advance(seconds, sample);
    const presented = frame && playback.filming && motion
        ? playback.filming.tripFrame({ frame, view, sample, elapsed: seconds, reduced: motion.matches, cancel })
        : frame;
    const manual = cancel ||
        !!(sample.move || sample.strafe || sample.turn || sample.lookX || sample.lookY || sample.camera);
    return { frame, presented, travel, manual };
}

export function pollPlayerInput(input: PlayerInput, seconds: number, paused: boolean) {
    const dialog = document.querySelector('dialog[open]');
    // The offer to save the app is shared with other games, so its dialog has no mark of this game's own.
    if (paused || dialog?.matches('[data-block-gameplay], save-app-offer dialog')) {
        input.clear();
    }
    else if (document.hidden || !document.hasFocus() || dialog) {
        input.controller.clear();
    }
    else {
        input.controller.poll(seconds);
    }
}
