import type { PlayFrame } from '../../../play/solo-play.ts';
import type { FjordScene } from '../../../scene/fjord-scene.ts';
import type { Studio } from '../../../world/studio.ts';
import type { Display, Playback } from '../../use-play-session.ts';
import { advanceFrame, pollPlayerInput } from './advance-frame.ts';
import { createFrameFeedback } from './create-frame-feedback.ts';
import { createReunionView } from './create-reunion-view.ts';

export const idleDisplay: Display = { prompt: '', message: '', driving: false, lit: false, glow: undefined, speed: 0 };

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
    const { studio, scene, input, publish, demo } = session;
    const localPlay = demo || view.testing ? undefined : play;
    const feedback = createFrameFeedback(playback, localPlay);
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
        const { frame, presented, travel, manual } = advanceFrame({ playback, seconds: elapsed, driving, reunion });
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
        const display = feedback({ frame, presented, now, focus, dismiss: shot?.dismiss, travel });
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
