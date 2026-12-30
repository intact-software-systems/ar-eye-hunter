import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { TravelForm } from '../abilities/travel/vehicle-form.ts';
import type { WorldEffectControl } from '../abilities/world-effect.ts';
import { adventureFor } from '../games/create-adventure.ts';
import { challengeName } from '../games/creative/challenge.ts';
import type { GateAction } from '../games/tide-gate.ts';
import type { ExplorerGesture } from '../play/explorer-gesture.ts';
import type { PulleyControl, RopeAction } from '../play/physics/pulley.ts';
import type { FactoryAction, FactoryControl } from '../play/physics/shell-factory.ts';
import { SoloPlay, type PlayFrame } from '../play/solo-play.ts';
import type { TripShot } from '../play/trip-camera.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { useResidentChoice } from '../terrain/resident-choice.tsx';
import { residentFor, type ResidentName } from '../terrain/residents.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { useFriendInvitation } from './companions/use-friend-invitation.ts';
import { usePlayCompanion } from './companions/use-play-companion.ts';
import { PlayerInput } from './input/player-input.ts';
import type { ReturnToPlay } from './return-to-play.ts';
import { idleDisplay } from './session/rendering/start-rendering.ts';
import { startSession } from './session/start-session.ts';
import type { SoundBank } from './sound-bank.ts';

export interface SessionProps {
    readonly returnToPlay?: ReturnToPlay;
    readonly demo?: StudioView;
    readonly home?: () => void;
    readonly backHome?: () => void;
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly studio: Studio;
    readonly audio: SoundBank;
}

export interface Display {
    whaleCabin?: SoloPlay['whaleCabin'];
    loose?: SoloPlay['loose']['control'];
    reunion?: { readonly dismiss: () => void; };
    canReplay?: boolean;
    tide?: GateAction;
    pulley?: PulleyControl;
    factory?: FactoryControl;
    shore?: { readonly id: string; readonly dismiss: () => void; };
    trip?: { readonly shot: TripShot; readonly available: readonly TripShot[]; };
    effect?: WorldEffectControl;
    transformation?: SoloPlay['transformation'];
    companionGuide?: string;
    waitingForWater?: boolean;
    nearResident?: boolean;
    invitedTo?: string;
    controller?: boolean;
    machineTrace?: string;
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
    readonly selectSubject: (id: string | undefined) => void;
    readonly watch: (view: PlayerInput['view']) => void;
    readonly input: PlayerInput;
    readonly publish: (display: Display) => void;
    readonly solo: React.RefObject<SoloPlay | undefined>;
}

export interface Playback {
    readonly shore?: string;
    readonly session: SessionDependencies;
    readonly world: StudioView['world'];
    readonly view: StudioView;
    readonly play: SoloPlay | undefined;
    readonly sandbox: SoloPlay | undefined;
    readonly filming: SoloPlay | undefined;
    readonly motion: MediaQueryList | undefined;
}

interface PlaySessionState {
    readonly subject: string | undefined;
    readonly home?: () => void;
    readonly onFoot: boolean;
    readonly mode: 'Fly' | 'Become' | 'Follow' | undefined;
    readonly watch: SessionDependencies['watch'];
    readonly become: (item: WorldObject | undefined) => boolean;
    readonly currentForm: () => WorldObject | undefined;
    readonly steeredHome: (item: WorldObject) => WorldObject | string;
    readonly swimNear: (target: GroundPoint) => string | undefined;
    readonly gesture: (name: ExplorerGesture) => void;
    readonly selectShot: (shot: TripShot, subject?: string) => void;
    readonly changeEffect: (control: WorldEffectControl) => void;
    readonly rope: (action: RopeAction) => void;
    readonly factory: (action: FactoryAction) => void;
    readonly exitVehicle: (id: string) => void;
    readonly transform: (id: string, form: TravelForm) => void;
    readonly companion: ReturnType<typeof usePlayCompanion>;
    readonly feed: (id: string) => void;
    readonly remember: (creation?: string, idea?: string) => GroundPoint | undefined;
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
    const { mode, watch, steeredHome } = useCameraMode(input, solo);
    const [hud, setHud] = useState<Display>(idleDisplay);
    const [subject, selectSubject] = useState<string>();
    const { resident, quiet } = useSessionResident(props, solo, hud.shore);
    useEffect(
        () => startSession({ ...props, input, watch, publish: setHud, solo, selectSubject }),
        [audio, studio, canvas, scene, input, demo, watch, reset, returnToPlay]
    );
    const onFoot = !hud.driving && !mode && (!hud.trip || hud.trip.shot === 'Steady');
    const companion = usePlayCompanion({
        onFoot,
        quiet,
        studio,
        scene,
        solo,
        reset,
        demo: !!demo,
        waitingForWater: !!hud.waitingForWater
    });
    const friend = companion && 'bond' in companion ? companion : undefined;
    const invitation = useFriendInvitation({ scene, reset, friend });
    return {
        home: props.home && !studio.snapshot().testing
            ? () => goHome({ props, solo, input, subject, hud })
            : props.home,
        subject,
        companion,
        onFoot,
        mode,
        watch,
        input,
        hud: invitation && !hud.message ? { ...hud, message: invitation } : hud,
        resident,
        ...createPlayActions(solo, input, props),
        steeredHome,
        gesture: (name: ExplorerGesture) => {
            solo.current?.gesture(name);
            friend?.demonstrate(name);
        },
        restart: () => setReset((value) => value + 1)
    };
}

interface HomeDeparture {
    readonly props: SessionProps;
    readonly solo: SessionDependencies['solo'];
    readonly input: PlayerInput;
    readonly subject: string | undefined;
    readonly hud: Display;
}

function goHome({ props, solo, input, subject, hud }: HomeDeparture) {
    const { studio, demo, returnToPlay } = props;
    const { world, testing } = studio.snapshot();
    if (solo.current && !studio.room && !testing && !demo) {
        const swimmer = input.view === 'Fly' ? undefined : input.view;
        const visiting = subject && world.objects.some((item) => item.id === subject && item.swim);
        const travelling = !world.game && (hud.driving || swimmer || visiting);
        const adventure = !!(adventureFor(world) || challengeName(world));
        if (travelling || adventure) {
            returnToPlay?.suspend({
                world,
                play: solo.current,
                adventure,
                swimmer,
                subject: swimmer?.id ?? subject,
                occupied: hud.occupied,
                progress: hud.game?.progress
            });
        }
    }
    props.home?.();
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
    function remember(creation?: string, idea?: string) {
        if (solo.current) {
            return returnToPlay?.remember({ world: studio.snapshot().world, play: solo.current, creation, idea });
        }
    }
    function feed(id: string) {
        solo.current?.feed(id);
    }
    function transform(id: string, form: TravelForm) {
        solo.current?.transform(id, form);
    }
    return {
        become: (item: WorldObject | undefined) => solo.current?.become(item) ?? false,
        swimNear: (target: GroundPoint) => {
            const view = input.view;
            if (!solo.current || !view || view === 'Fly') {
                return 'Take control of a swimmer first.';
            }
            const result = solo.current.swimNear(view, target);
            if (result.right) {
                input.steeringSamples++;
            }
            return result.left;
        },
        currentForm: () => solo.current?.form,
        selectShot: (shot: TripShot, subject?: string) => solo.current?.tripCamera.select(shot, subject),
        changeEffect,
        rope: (action: RopeAction) => solo.current?.pulley.use(action),
        factory: (action: FactoryAction) => solo.current?.factory?.use(action),
        invite: (id: string | undefined) => solo.current?.invitation.invite(id),
        remember,
        feed,
        exitVehicle: (id: string) => solo.current?.exitVehicle(id),
        transform
    };
}

function useSessionResident(
    { studio, demo, scene, returnToPlay }: SessionProps,
    solo: SessionDependencies['solo'],
    shore: Display['shore']
) {
    const { visible, eligible, meet, busy, setWorld } = useResidentChoice();
    const world = studio.snapshot().world;
    useEffect(() => {
        if (shore && !busy && !eligible && world.objects.some((item) => item.id === shore.id)) {
            setWorld(world.id, meet);
        }
    }, [shore, world, busy, eligible, meet, setWorld]);
    const resident = visible && !demo && !world.game ? residentFor(world.terrain) : undefined;
    useLayoutEffect(() => {
        if (resident) {
            scene.meetResident(world, returnToPlay?.borrowedVersion);
            return () => {
                solo.current?.invitation.invite(undefined);
                scene.meetResident(undefined);
            };
        }
    }, [scene, resident, world, returnToPlay, solo]);
    return { resident, quiet: busy || !(eligible ? visible : meet) };
}

function useCameraMode(input: PlayerInput, solo: React.RefObject<SoloPlay | undefined>) {
    const steeredHome = useCallback(
        (item: WorldObject) =>
            solo.current?.steeredHome(item, input.view === 'Fly' ? undefined : input.view) ?? 'Return to the creation.',
        [input]
    );
    const [camera, setCamera] = useState<PlayerInput['view']>();
    const mode = camera === 'Fly' ? camera : camera?.mode;
    const watch = useCallback((view: PlayerInput['view']) => {
        input.clear();
        solo.current?.tripCamera.select('Steady');
        input.view = view;
        setCamera(view);
    }, [input]);

    return { mode, watch, steeredHome };
}
