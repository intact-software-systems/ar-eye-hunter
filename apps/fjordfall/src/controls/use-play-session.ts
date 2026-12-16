import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { TravelForm } from '../abilities/travel-design.ts';
import type { WorldEffectControl } from '../abilities/world-effect.ts';
import { isBrokenBridge } from '../games/broken-bridge.ts';
import { adventureFor } from '../games/create-adventure.ts';
import {
    SoloPlay,
    type PlayFrame
} from '../play/solo-play.ts';
import type { TripShot } from '../play/trip-camera.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor, type ResidentName } from '../terrain/residents.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { usePlayCompanion } from './companion-menu.tsx';
import { PlayerInput } from './player-input.ts';
import type { ReturnToPlay } from './return-to-play.ts';
import { idleDisplay, startRendering } from './session/start-rendering.ts';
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
    trip?: { readonly shot: TripShot; readonly available: readonly TripShot[]; };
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

interface SessionDependencies extends SessionProps {
    readonly input: PlayerInput;
    readonly publish: (display: Display) => void;
    readonly solo: React.RefObject<SoloPlay | undefined>;
}

export interface Playback {
    readonly session: SessionDependencies;
    readonly world: StudioView['world'];
    readonly view: StudioView;
    readonly play: SoloPlay | undefined;
    readonly sandbox: SoloPlay | undefined;
    readonly filming: SoloPlay | undefined;
    readonly motion: MediaQueryList | undefined;
}

interface PlaySessionState {
    readonly selectShot: (shot: TripShot, subject?: string) => void;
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
    return {
        companion,
        input,
        hud,
        resident,
        ...createPlayActions(solo, input, props),
        restart: () => setReset((value) => value + 1)
    };
}

function createPlayActions(
    solo: SessionDependencies['solo'],
    input: PlayerInput,
    { returnToPlay, studio }: SessionProps
) {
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
        selectShot: (shot: TripShot, subject?: string) => solo.current?.tripCamera.select(shot, subject),
        changeEffect,
        invite: (id: string | undefined) => solo.current?.invitation.invite(id),
        remember,
        feed,
        transform
    };
}

function startSession(session: SessionDependencies) {
    const { studio, canvas, input, audio, demo, solo } = session;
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
    const soloPlay = !testing && !demo ? play : undefined;
    const sandbox = world.game ? undefined : soloPlay;
    if (sandbox) {
        input.navigation.spawn = sandbox.resetPoint();
    }

    const adventure = soloPlay && (adventureFor(world) || (sandbox && isBrokenBridge(world)));
    const ride = adventure ? 'ride' : undefined;
    const entry = studio.takeRelease();
    const launch = sandbox && typeof entry === 'string' && entry !== ride ? entry : undefined;
    const released = typeof entry === 'object' ? entry.visit : entry ?? ride;
    const filming = adventure ? undefined : sandbox;
    const motion = sandbox ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    const stopWatching = () => sandbox?.stopWatchingRelease();
    const playback = { session, view, world, play, sandbox, motion, filming };
    startAtEntry(playback, released, stopWatching);
    const detach = input.bind(canvas);
    const stop = startRendering(playback, launch);
    return () => {
        motion?.removeEventListener('change', stopWatching);
        stop();
        detach();
        audio.stop();
        solo.current = undefined;
    };
}

function startAtEntry(playback: Playback, released: string | undefined, stopWatching: () => void) {
    const { session, view, world, play, sandbox, motion } = playback;
    const { returnToPlay, studio, canvas, scene, audio, demo } = session;
    const { testing } = view;
    if (!released) {
        if (testing?.label === 'World effect') {
            play?.startAtCreation(testing.source, scene.aspect);
        }
        else if (play && !testing && !demo) {
            returnToPlay?.resume(world, play);
        }
        return;
    }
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
