import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { TravelForm } from '../abilities/travel-design.ts';
import type { WorldEffectControl } from '../abilities/world-effect.ts';
import { isBrokenBridge } from '../games/broken-bridge.ts';
import { companionGuide, splitRockClearance } from '../games/companion-guide.ts';
import { adventureFor } from '../games/create-adventure.ts';
import { lagoonLantern } from '../home/lagoon.ts';
import {
    SoloPlay,
    type PlayFrame,
    type SoloFrame
} from '../play/solo-play.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor, type ResidentName } from '../terrain/residents.ts';
import { cameraDepth } from '../terrain/swimming-water.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { usePlayCompanion } from './companion-menu.tsx';
import { PlayerInput } from './player-input.ts';
import type { ReturnToPlay } from './return-to-play.ts';
import type { SoundBank } from './sound-bank.ts';

export interface SessionProps {
    readonly returnToPlay?: ReturnToPlay;
    readonly demo?: StudioView;
    readonly backHome?: () => void;
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly studio: Studio;
    readonly audio: SoundBank;
}

export interface Display {
    effect?: WorldEffectControl;
    transformation?: SoloPlay['transformation'];
    companionGuide?: string;
    waitingForWater?: boolean;
    nearResident?: boolean;
    invitedTo?: string;
    controller?: boolean;
    trialSuccess?: SoloPlay['trialSuccess'];
    portal?: string;
    directions?: string;
    flightHeight?: string;
    underwater?: boolean;
    feeding?: boolean;
    jumping?: boolean;
    game?: PlayFrame['game'];
    focus?: string;
    prompt: string;
    speed: number;
    driving: boolean;
    occupied?: string;
    message: string;
    lit: boolean;
    glow: string | undefined;
}

const idleDisplay: Display = { prompt: '', message: '', driving: false, lit: false, glow: undefined, speed: 0 };

interface SessionDependencies extends SessionProps {
    readonly input: PlayerInput;
    readonly publish: (display: Display) => void;
    readonly solo: React.RefObject<SoloPlay | undefined>;
}

interface Playback {
    readonly session: SessionDependencies;
    readonly view: StudioView;
    readonly play: SoloPlay | undefined;
    readonly sandbox: SoloPlay | undefined;
    readonly motion: MediaQueryList | undefined;
}

interface FrameStep {
    readonly frame: PlayFrame | undefined;
    readonly travel: boolean;
}

interface PlaySessionState {
    readonly changeEffect: (control: WorldEffectControl) => void;
    readonly transform: (id: string, form: TravelForm) => void;
    readonly companion: ReturnType<typeof usePlayCompanion>;
    readonly feed: (id: string) => void;
    readonly remember: (creation?: string) => GroundPoint | undefined;
    readonly input: PlayerInput;
    readonly hud: Display;
    readonly resident: ResidentName | undefined;
    readonly invite: (id: string | undefined) => void;
    readonly restart: () => void;
}

export function usePlaySession(props: SessionProps): PlaySessionState {
    const { audio, studio, canvas, scene, demo, returnToPlay } = props;
    const solo = useRef<SoloPlay | undefined>(undefined);
    const [input] = useState(() => new PlayerInput());
    const [reset, setReset] = useState(0);

    const { visible } = useResidentChoice();
    const world = studio.snapshot().world;
    const resident = visible && !demo && !world.game ? residentFor(world.terrain) : undefined;
    useLayoutEffect(() => {
        if (resident) {
            scene.meetResident(world, returnToPlay?.borrowedVersion);
            return () => {
                solo.current?.invitation.invite(undefined);
                scene.meetResident(undefined);
            };
        }
    }, [scene, resident, world, returnToPlay]);
    const [hud, setHud] = useState<Display>(idleDisplay);
    useEffect(() => startSession({ audio, studio, canvas, scene, demo, returnToPlay, input, publish: setHud, solo }), [
        audio,
        studio,
        canvas,
        scene,
        input,
        demo,
        reset,
        returnToPlay
    ]);
    const companion = usePlayCompanion({
        studio,
        scene,
        solo,
        reset,
        demo: !!demo,
        waitingForWater: !!hud.waitingForWater
    });
    function changeEffect(control: WorldEffectControl) {
        if (!input.previewing && input.soloElapsed(1) > 0) {
            solo.current?.changeEffect(control.source, !control.active, input.view);
        }
    }
    function remember(creation?: string) {
        if (solo.current) {
            return returnToPlay?.remember(studio.snapshot().world, creation, solo.current);
        }
    }
    function feed(id: string) {
        solo.current?.feed(id);
    }
    function transform(id: string, form: TravelForm) {
        solo.current?.transform(id, form);
    }
    return {
        companion,
        changeEffect,
        input,
        hud,
        resident,
        invite: (id) => solo.current?.invitation.invite(id),
        remember,
        feed,
        transform,
        restart: () => setReset((value) => value + 1)
    };
}

function computeDisplay(
    frame: SoloFrame,
    colours: ReadonlyMap<string, string>
): Display {
    let lit = false;
    let glow: string | undefined;
    for (const pose of frame.poses) {
        if (pose.lit) {
            lit = true;
            if (pose.id === frame.occupied) {
                glow = colours.get(pose.id);
            }
        }
    }
    const depth = frame.depth;
    return {
        underwater: depth !== undefined && depth > 0,
        flightHeight: depth === undefined
            ? undefined
            : depth > 0
            ? 'Underwater · ' + depth.toFixed(1) + ' m deep'
            : Math.round(frame.camera.y) + ' m',
        game: frame.game,
        prompt: frame.prompt,
        message: frame.message,
        speed: Math.round(Math.abs(frame.speed) * 3.6),
        occupied: frame.occupied,
        driving: !!frame.occupied,
        lit,
        glow
    };
}

function createGuideReader({ view, play }: Playback) {
    const world = view.testing?.world ?? view.world;
    const hazard = world.game?.objectives.find((goal) => goal.kind === 'Hazard')?.object;
    const splitRock = adventureFor(world) === 'The Lost Lighthouse' ? splitRockClearance(world) : undefined;
    return function guide (frame: PlayFrame) {
        const target = play?.companionTarget;
        if (play && target) {
            const walking = play.walkingView();
            const origin = walking ? { ...walking, y: 0 } : frame.poses.find((pose) => pose.id === frame.occupied);
            if (origin) {
                return companionGuide({
                    origin,
                    yaw: frame.camera.yaw,
                    poses: frame.poses,
                    target,
                    splitRock,
                    hazard
                });
            }
        }
    };
}

function createDisplayReader(playback: Playback) {
    const { session, view, sandbox, play } = playback;
    const { input, demo } = session;
    const world = view.testing?.world ?? view.world;
    const guide = createGuideReader(playback);
    const colours = new Map(world.objects.map((item) => [item.id, item.light]));
    let lightUntil = 0;
    let glow: string | undefined;
    return function readDisplay (frame: PlayFrame, now: number, focus: string | undefined) {
        const display = computeDisplay(frame, colours);
        display.transformation = sandbox?.transformation;
        display.invitedTo = sandbox?.invitation.invitedTo;
        display.companionGuide = guide(frame);
        if (world.game?.diving && world.terrain) {
            const depth = cameraDepth(world.terrain, frame.camera);
            if (depth > 0) {
                display.underwater = true;
                display.flightHeight = 'Underwater · ' + depth.toFixed(1) + ' m deep';
            }
        }
        if (display.lit) {
            lightUntil = now + 550;
            glow = display.glow;
        }
        else if (now < lightUntil) {
            display.lit = true;
            display.glow = glow;
        }
        display.focus = focus;
        if (!demo) {
            display.effect = play?.effectControl(input.view);
        }
        display.controller = input.controller.connected;
        display.waitingForWater = play?.waitingForWater;
        if (sandbox) {
            display.directions = input.navigation.update(frame, sandbox.walkingView(), input.view);
        }
        else if (!play && input.navigation.target) {
            display.directions = input.navigation.update(frame, undefined, undefined);
        }
        display.trialSuccess = play?.trialSuccess;
        if (play && !view.testing && !demo && !input.view && view.portals.length) {
            display.portal = play.nearbyPortal(view.portals);
        }
        display.feeding = play?.feeding;
        display.jumping = input.view && input.view !== 'Fly' ? play?.jumping(input.view.id) : undefined;
        return display;
    };
}

function startSession(session: SessionDependencies) {
    const { studio, canvas, input, audio, scene, demo, returnToPlay, solo } = session;
    const view = demo ?? studio.snapshot();
    const { testing } = view;
    const world = testing?.world ?? view.world;
    const play = studio.room && !testing ? undefined : new SoloPlay(
        world,
        testing?.source,
        testing && {
            mode: testing.label === 'Camera' ? 'camera' : testing.candidate ? 'workshop' : 'trial',
            test: testing.label
        }
    );
    solo.current = play;
    const sandbox = !testing && !demo && !world.game && !studio.room ? play : undefined;
    if (sandbox) {
        input.navigation.spawn = sandbox.resetPoint();
    }

    const adventure = play && !demo && !testing && (adventureFor(world) || (sandbox && isBrokenBridge(world)));
    const ride = adventure ? 'ride' : undefined;
    const entry = studio.takeRelease();
    const launch = sandbox && typeof entry === 'string' && entry !== ride ? entry : undefined;
    const released = typeof entry === 'object' ? entry.visit : entry ?? ride;
    const motion = released && sandbox ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    const stopWatching = () => sandbox?.stopWatchingRelease();
    if (released) {
        returnToPlay?.clear();
        const bond = studio.companion.snapshot().bond;
        if (sandbox && bond?.world === world.id && bond.object === released) {
            // The camera may still have the workshop aspect until the next resize callback.
            const aspect = canvas.clientHeight ? canvas.clientWidth / canvas.clientHeight : scene.aspect;
            sandbox.startAtCreation(released, aspect < 1 ? aspect * .68 : aspect, bond);
        }
        else if (world.objects.some((item) => item.id === released && item.swim)) {
            if (sandbox && motion && !motion.matches) {
                sandbox.startAtCreation(released);
                motion.addEventListener('change', stopWatching, { once: true });
            }
            audio.cue('Release');
        }
        else {
            play?.startAtCreation(released, scene.aspect);
        }
    }
    else if (testing?.label === 'World effect') {
        play?.startAtCreation(testing.source, scene.aspect);
    }
    else if (play && !testing && !demo) {
        returnToPlay?.resume(world, play);
    }

    const detach = input.bind(canvas);
    const stop = startRendering({ session, view, play, sandbox, motion }, launch);
    return () => {
        motion?.removeEventListener('change', stopWatching);
        stop();
        detach();
        audio.stop();
        solo.current = undefined;
    };
}

function advanceFrame(playback: Playback, seconds: number, driving: boolean): FrameStep {
    const { session, play, sandbox, motion } = playback;
    const { studio, input, scene, demo } = session;
    const travel = input.takeTravel();
    const sample = input.sample(driving, scene.aspect);
    if (sandbox?.watchingRelease && (travel || input.takeControl() || motion?.matches)) {
        sandbox.stopWatchingRelease();
    }

    const view = demo && input.view && input.view !== 'Fly' && input.view.mode === 'Become'
        ? { ...input.view, landmark: lagoonLantern }
        : input.view;
    const frame = play ? play.advance(seconds, sample, view) : studio.room?.play?.advance(seconds, sample);
    return { frame, travel };
}

function startRendering(playback: Playback, launch: string | undefined) {
    const { session, view, play, sandbox } = playback;
    const { studio, scene, input, publish, audio, demo } = session;
    const displayFor = createDisplayReader(playback);
    let then = performance.now();
    let driving = false;
    let previous = '';
    let lastFrame: PlayFrame | undefined;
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
        const { frame, travel } = advanceFrame(playback, elapsed, driving);
        handle = requestAnimationFrame(render);
        if (!frame) {
            if (previous !== 'waiting') {
                publish({ ...idleDisplay, message: 'Waiting for host…' });
                previous = 'waiting';
            }
            return;
        }

        const focus = input.view ? undefined : sandbox?.focus();
        if (play || studio.room?.host || lastFrame?.tick !== frame.tick) {
            // The companion inventory replaces the saved drawing before the first play frame.
            if (!lastFrame && launch) {
                scene.water.release(launch);
            }
            scene.play(frame, elapsed, { focus, walker: sandbox?.walkingView() });
            lastFrame = frame;
        }
        for (const sound of frame.sounds) {
            audio.play(sound);
        }
        const display = displayFor(frame, now, focus);
        display.nearResident = scene.nearResident;
        if (
            travel && play && !demo && !view.testing && !input.view && !frame.occupied &&
            (display.portal || view.returnWorld)
        ) {
            void studio.travel(display.portal);
        }
        driving = display.driving;
        const signature = JSON.stringify(display);
        if (signature !== previous) {
            publish(display);
            previous = signature;
        }
    }
    let handle = requestAnimationFrame(render);
    return () => cancelAnimationFrame(handle);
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
