import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import { blockedLanding } from '../play/playground-friends.ts';
import { harmless } from '../scene/neighbour-toy.ts';

import type { TravelForm } from '../abilities/travel-design.ts';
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
import { haveMet } from '../world/companion-choice.ts';
import type { GroundPoint, WorldObject } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { PlayerInput } from './input/player-input.ts';
import type { ReturnToPlay } from './return-to-play.ts';
import { idleDisplay } from './session/start-rendering.ts';
import { startSession } from './session/start-session.ts';
import { usePlayCompanion } from './session/use-play-companion.ts';
import { useAmbientWildlife } from './settings/device-settings.tsx';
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
    readonly home?: () => void;
    readonly onFoot: boolean;
    readonly mode: 'Fly' | 'Become' | 'Follow' | undefined;
    readonly watch: SessionDependencies['watch'];
    readonly become: (item: WorldObject | undefined) => boolean;
    readonly currentForm: () => WorldObject | undefined;
    readonly steeredHome: (item: WorldObject) => WorldObject | string;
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
    const steeredHome = useCallback(
        (item: WorldObject) =>
            solo.current?.steeredHome(item, input.view === 'Fly' ? undefined : input.view) ?? 'Return to the creation.',
        [input]
    );
    const [reset, setReset] = useState(0);
    const [mode, setMode] = useState<PlaySessionState['mode']>();
    const watch = useCallback((view: PlayerInput['view']) => {
        input.clear();
        solo.current?.tripCamera.select('Steady');
        input.view = view;
        setMode(view === 'Fly' ? view : view?.mode);
    }, [input]);

    const [hud, setHud] = useState<Display>(idleDisplay);
    const [invitation, inviteOver] = useState('');
    const { resident, quiet } = useSessionResident(props, solo, hud.shore);
    useEffect(
        () => startSession({ audio, studio, canvas, scene, demo, returnToPlay, input, watch, publish: setHud, solo }),
        [
            audio,
            studio,
            canvas,
            scene,
            input,
            demo,
            watch,
            reset,
            returnToPlay
        ]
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
    const visitor = friend?.visitor;
    const ambient = useAmbientWildlife();
    const curious = ambient && onFoot && !quiet && friend?.bond.travelling && !friend.adventure && !friend.waiting;
    useEffect(() => {
        if (visitor && curious && friend) {
            const neighbours = friend.friends.filter((peer) =>
                peer.world === friend.world.id && !peer.outing && haveMet(peer, friend.bond)
            );
            const personality = friend.bond.personality ?? 'Curious';
            const play = solo.current;
            const game = friend.bond.game;
            const landing = friend.bond.movement === 'Fly' ? blockedLanding(friend.world) : undefined;
            const favourite = game?.world === friend.world.id
                ? friend.world.objects.find((item) =>
                    item.id === game.toy && harmless(item) &&
                    !friend.friends.some((peer) => peer.world === game.world && peer.object === item.id)
                )?.id
                : undefined;
            return scene.noticeInventions(visitor, {
                favourite: landing ?? favourite,
                neighbours: neighbours.map((peer) => peer.object),
                personality,
                inspect: (target, id) => {
                    const toy = target && friend.world.objects.find((item) => item.id === target);
                    inviteOver(
                        toy && target === landing
                            ? 'Follow me · Check the crossing'
                            : toy
                            ? (target === favourite ? 'Let’s play with ' : 'Come see ') + toy.name
                            : ''
                    );
                    const peer = neighbours.find((other) =>
                        other.object === id && !other.house && other.personality !== 'Shy' &&
                        (other.movement ?? 'Ground') === 'Ground'
                    );
                    play?.inspectInvention(target, personality, peer?.object);
                }
            });
        }
    }, [scene, visitor, curious, reset, friend?.friends, friend?.bond, friend?.world]);
    function goHome() {
        const { world, testing } = studio.snapshot();
        if (solo.current && !studio.room && !testing && !demo && (adventureFor(world) || challengeName(world))) {
            returnToPlay?.suspendAdventure(world, solo.current, hud.game?.progress);
        }
        props.home?.();
    }
    return {
        home: props.home && !studio.snapshot().testing ? goHome : props.home,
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
            return returnToPlay?.remember(studio.snapshot().world, creation, solo.current, idea);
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
