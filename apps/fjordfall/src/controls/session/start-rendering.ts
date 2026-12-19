import { fantasyDestination } from '../../games/fantasy/destination.ts';
import { lagoonLantern } from '../../home/lagoon.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import type { Display, Playback } from '../use-play-session.ts';
import { createAdventureMemory } from './adventure-memory.ts';
import { createDisplayReader } from './create-display-reader.ts';
import { createSoundscape } from './create-soundscape.ts';
import { createReunionView } from './reunion-view.ts';
import { createShellMemory } from './shell-memory.ts';

export const idleDisplay: Display = { prompt: '', message: '', driving: false, lit: false, glow: undefined, speed: 0 };

interface FrameStep {
    readonly frame: PlayFrame | undefined;
    readonly presented: PlayFrame | undefined;
    readonly travel: boolean;
    readonly manual: boolean;
}

function advanceFrame(
    playback: Playback,
    seconds: number,
    driving: boolean,
    reunion: ReturnType<typeof createReunionView>
): FrameStep {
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

export function sceneOptions(
    { play, sandbox, filming }: Pick<Playback, 'play' | 'sandbox' | 'filming'>,
    focus?: string
) {
    const walker = play?.walkingView();
    return {
        sandbox: !!filming,
        focus: filming && filming.tripCamera.shot !== 'Steady' ? undefined : focus,
        walker: sandbox ? walker : undefined,
        form: walker?.thirdPerson ? play?.form : undefined,
        pilot: play?.pilot,
        activity: !walker || walker.thirdPerson ? play?.explorerActivity : undefined,
        gesture: walker?.thirdPerson ? play?.gesturePose : undefined
    };
}

function showRelease(scene: FjordScene, launch: ReturnType<Studio['takeRelease']>) {
    if (typeof launch === 'string') {
        scene.water.release(launch);
    }
    else if (launch?.wake) {
        scene.arrive(launch.visit, launch.wake);
    }
}

export function startRendering(playback: Playback, launch: ReturnType<Studio['takeRelease']>) {
    const { session, view, play, sandbox } = playback;
    const { studio, scene, input, publish, audio, demo } = session;
    const displayFor = createDisplayReader(playback);
    const localPlay = play && !demo && !view.testing;
    const visit = localPlay ? createAdventureMemory(playback.world, play, studio.companion) : undefined;
    const shore = localPlay && sandbox ? createShellMemory(play, studio.companion) : undefined;
    const soundscape = play ? createSoundscape(audio, fantasyDestination(playback.world.game)) : undefined;
    const falls = playback.world.terrain?.edits['1,3,-6'] === 'Water' &&
        playback.world.objects.some((o) => o.id === 'river-foam');
    let nextDrop = 0;
    let then = performance.now();
    let driving = false;
    let lastFrame: PlayFrame | undefined;
    let atEntry = !!sandbox && view.portals.length > 0;
    const publishChanges = createPublisher(publish);
    const reunion = createReunionView(playback.world);
    function render(now: number) {
        const seconds = Math.max(0, (now - then) / 1000);
        const elapsed = localPlay && !studio.room ? input.soloElapsed(seconds) : seconds;
        then = now;
        if (play && (input.previewing || elapsed === 0 && lastFrame)) {
            input.clear();
            handle = requestAnimationFrame(render);
            return;
        }

        pollPlayerInput(input, seconds, !play && !!studio.room?.access.paused);
        const { frame, presented, travel, manual } = advanceFrame(playback, elapsed, driving, reunion);
        handle = requestAnimationFrame(render);
        if (!frame || !presented) {
            publishChanges({ ...idleDisplay, message: 'Waiting for host…' });
            return;
        }

        // The companion inventory replaces the saved drawing before the first play frame.
        if (!lastFrame) {
            showRelease(scene, launch);
        }
        const focus = input.view ? undefined : sandbox?.focus();
        const shot = reunion?.present(presented, scene.aspect);
        if (play || studio.room?.host || lastFrame?.tick !== frame.tick || shot?.changed) {
            const options = sceneOptions(playback, focus);
            atEntry &&= !manual && !!options.focus && view.portals.some((link) => link.object === options.focus);
            const wings = sandbox && input.winged && input.view === 'Fly' && !playback.world.game &&
                sandbox.explorerActivity;
            if (wings) {
                scene.play(wingFlight(presented), elapsed, {
                    ...options,
                    form: undefined,
                    walker: undefined,
                    activity: { ...wings, airborne: true, swimming: false, look: 0 }
                });
            }
            else {
                scene.play(shot?.frame ?? presented, elapsed, atEntry ? { ...options, framePortal: true } : options);
            }
            lastFrame = frame;
        }
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        soundscape?.(frame);
        if (falls && frame.tick >= nextDrop && Math.hypot(frame.camera.x - 2, frame.camera.z + 6) < 10) {
            audio.echo([742, 601, 412]);
            nextDrop = frame.tick + 172;
        }
        const display = displayFor({ frame, presented, now, focus });
        if (shot?.dismiss) {
            display.reunion = { dismiss: shot.dismiss };
        }
        const recall = visit?.(frame, studio.snapshot().worlds);
        if (shore && !input.view && 'shellBank' in frame) {
            const found = shore(frame, studio.snapshot().worlds);
            display.message ||= found ?? '';
        }
        if (recall && display.companionGuide) {
            display.companionGuide += ' · ' + recall;
        }
        if (travel && localPlay && !input.view && !frame.occupied && (display.portal || view.returnWorld)) {
            void studio.travel(display.portal);
        }
        driving = display.driving;
        publishChanges(display);
    }
    let handle = requestAnimationFrame(render);
    return () => cancelAnimationFrame(handle);
}

// Keep the free-flight position as the pilot. The walker remains at the safe departure point.
function wingFlight(frame: PlayFrame): PlayFrame {
    const { x, y, z, yaw, pitch } = frame.camera;
    const angle = Math.max(-1.15, Math.min(.65, pitch - .2));
    const reach = 5 * Math.cos(angle);
    return {
        ...frame,
        players: [{ id: 'solo', x, y: y - .25, z, yaw }],
        camera: {
            x: x + reach * Math.sin(yaw),
            z: z + reach * Math.cos(yaw),
            y: y + .8 - 5 * Math.sin(angle),
            yaw,
            pitch: angle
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

function pollPlayerInput(input: PlayerInput, seconds: number, paused: boolean) {
    const dialog = document.querySelector('dialog[open]');
    if (paused || dialog?.hasAttribute('data-block-gameplay')) {
        input.clear();
    }
    else if (document.hidden || !document.hasFocus() || dialog) {
        input.controller.clear();
    }
    else {
        input.controller.poll(seconds);
    }
}
