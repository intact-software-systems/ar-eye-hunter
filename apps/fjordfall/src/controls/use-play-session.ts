import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TravelForm } from '../abilities/travel-design.ts';
import type { WorldEffectControl } from '../abilities/world-effect.ts';
import { SoloPlay, type PlayFrame } from '../play/solo-play.ts';
import type { TripShot } from '../play/trip-camera.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor, type ResidentName } from '../terrain/residents.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { PlayerInput } from './input/player-input.ts';
import type { ReturnToPlay } from './return-to-play.ts';
import { idleDisplay } from './session/start-rendering.ts';
import { startSession } from './session/start-session.ts';
import { usePlayCompanion } from './session/use-play-companion.ts';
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

export interface SessionDependencies extends SessionProps {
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
