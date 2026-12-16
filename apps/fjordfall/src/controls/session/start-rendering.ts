import { fantasyDestination } from '../../games/fantasy/destination.ts';
import { lagoonLantern } from '../../home/lagoon.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { PlayerInput } from '../player-input.ts';
import type { Display, Playback } from '../use-play-session.ts';
import { createDisplayReader } from './create-display-reader.ts';

export const idleDisplay: Display = { prompt: '', message: '', driving: false, lit: false, glow: undefined, speed: 0 };

interface FrameStep {
    readonly frame: PlayFrame | undefined;
    readonly presented: PlayFrame | undefined;
    readonly travel: boolean;
}

function advanceFrame(playback: Playback, seconds: number, driving: boolean): FrameStep {
    const { session, play, sandbox, motion } = playback;
    const { studio, input, scene, demo } = session;
    const travel = input.takeTravel();
    const sample = input.sample(driving, scene.aspect);
    const cancel = input.takeControl() || travel;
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
    return { frame, presented, travel };
}

export function startRendering(playback: Playback, launch: string | undefined) {
    const { session, view, play, sandbox } = playback;
    const { studio, scene, input, publish, audio, demo } = session;
    const displayFor = createDisplayReader(playback);
    const soundscape = play ? createSoundscape(audio, fantasyDestination(playback.world.game)) : undefined;
    let then = performance.now();
    let driving = false;
    let lastFrame: PlayFrame | undefined;
    const publishChanges = createPublisher(publish);
    function render(now: number) {
        const seconds = Math.max(0, (now - then) / 1000);
        const elapsed = play && !view.testing && !demo && !studio.room ? input.soloElapsed(seconds) : seconds;
        then = now;
        if (play && (input.previewing || elapsed === 0 && lastFrame)) {
            input.clear();
            handle = requestAnimationFrame(render);
            return;
        }

        pollController(input, seconds, !play && !!studio.room?.access.paused);
        const { frame, presented, travel } = advanceFrame(playback, elapsed, driving);
        handle = requestAnimationFrame(render);
        if (!frame || !presented) {
            publishChanges({ ...idleDisplay, message: 'Waiting for host…' });
            return;
        }

        const focus = input.view ? undefined : sandbox?.focus();
        if (play || studio.room?.host || lastFrame?.tick !== frame.tick) {
            // The companion inventory replaces the saved drawing before the first play frame.
            if (!lastFrame && launch) {
                scene.water.release(launch);
            }
            scene.play(presented, elapsed, {
                focus: playback.filming && playback.filming.tripCamera.shot !== 'Steady' ? undefined : focus,
                walker: sandbox?.walkingView()
            });
            lastFrame = frame;
        }
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        soundscape?.(frame);
        const display = displayFor({ frame, presented, now, focus });
        if (
            travel && play && !demo && !view.testing && !input.view && !frame.occupied &&
            (display.portal || view.returnWorld)
        ) {
            void studio.travel(display.portal);
        }
        driving = display.driving;
        publishChanges(display);
    }
    let handle = requestAnimationFrame(render);
    return () => cancelAnimationFrame(handle);
}

const melodies = {
    'The Enchanted Forest': { quiet: [523, 659, 523], carrying: [784, 659, 1047], finish: 'Chime' },
    'The Forgotten Valley': { quiet: [131, 196, 165], carrying: [262, 330, 392], finish: 'Bell' },
    'The Deep Blue': { quiet: [196, 392, 196], carrying: [392, 587, 392], finish: 'Bell' },
    'Cloud Kingdom': { quiet: [659, 988, 1319], carrying: [784, 988, 1568], finish: 'Chime' },
    'Dragon Island': { quiet: [110, 82, 55], carrying: [147, 165, 220], finish: 'Horn' }
} as const;
function createSoundscape(audio: Playback['session']['audio'], destination: ReturnType<typeof fantasyDestination>) {
    if (!destination) {
        return;
    }
    const melody = melodies[destination];
    let next = 60;
    let won = false;
    return function sound (frame: PlayFrame) {
        if (frame.game?.result === 'solo won' && !won) {
            won = true;
            audio.play(melody.finish);
        }
        if (!frame.game?.result && frame.tick >= next) {
            next = frame.tick + 360;
            audio.echo(
                frame.game?.inventory.length ||
                    (destination === 'The Enchanted Forest' &&
                        frame.poses.some((pose) => pose.id === 'dusk-lamp' && pose.lit))
                    ? melody.carrying
                    : melody.quiet
            );
        }
    };
}

function createPublisher(publish: Playback['session']['publish']) {
    let previous = '';
    return function publishChanges (display: Display) {
        const signature = JSON.stringify(display);
        if (signature !== previous) {
            publish(display);
            previous = signature;
        }
    };
}

function pollController(input: PlayerInput, seconds: number, paused: boolean) {
    if (paused) {
        input.clear();
    }
    else if (document.hidden || !document.hasFocus() || document.querySelector('dialog[open]')) {
        input.controller.clear();
    }
    else {
        input.controller.poll(seconds);
    }
}
