import {
    Camera,
    Menu,
    Plus,
    RotateCcw
} from 'lucide-react';
import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { placementLabel } from '../../drawing/guide/challenge-hints.tsx';
import { isLittleFjordVillage } from '../../games/village/little-fjord-village.ts';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import { canSwimNearby } from '../../play/session/swim-near.ts';
import { isReveal } from '../../play/trip-camera.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { revisionAction } from '../../world/placement/place-revision.ts';
import { HomeButton } from '../actions/home-button.tsx';
import { placeDraft } from '../actions/place-draft.ts';
import { PlayControls, TrialInstructions } from '../actions/session-bar.tsx';
import { PhotoMode } from '../album/photo-mode.tsx';
import { shotLabels, TripShots } from '../album/trip-shots.tsx';
import { CompanionMenu } from '../encounters/companion-menu.tsx';
import { DrawingInvitation } from '../encounters/draw-together.tsx';
import { InviteResident } from '../encounters/invite-resident.tsx';
import { ExplorationMap } from '../map/exploration-map.tsx';
import type * as PlaySession from '../play-session.tsx';
import { useSoundSettings } from '../settings/device-settings.tsx';
import { DrawingForm } from './drawing-form.tsx';
import {
    EffectButton,
    ExplorerGestures,
    Mute,
    PlaySpeed,
    PlayTools
} from './play-tools.tsx';
import { usePlayDialog } from './use-play-dialog.ts';

import './playback-bar.css';

interface PlaybackControls extends PlaySession.PlayControls {
    readonly setMinimal: (minimal: boolean) => void;
    readonly rate: number;
    readonly speed: (value: 0 | .25 | 1) => void;
}

export function PlaybackBar(controls: PlaybackControls) {
    const { props, session, canAdjust, replay, rate } = controls;
    const { studio } = props;
    const { input, hud } = session;
    const { world, testing } = props.demo ?? studio.snapshot();
    const { sound } = useSoundSettings();
    const reset = () => studio.room && !testing ? studio.room.setPlaying(true) : replay();
    return (
        <>
            <div className="hud top">
                {session.home && <HomeButton studio={studio} home={session.home} input={input} />}
                {canAdjust && <PlayMenu {...controls} />}
                {canAdjust && !controls.quiet && !world.game && !controls.pilotingBridge && (
                    <DrawButton
                        {...controls}
                    />
                )}
                {props.backHome
                    ? <button onClick={props.backHome}>Back home</button>
                    : !controls.quiet && (
                        <PlayControls studio={studio} input={input} reset={canAdjust ? undefined : reset} />
                    )}
                {testing?.label === 'creation' && <TrialPlacement {...controls} />}
                {!canAdjust && <Mute />}
                {rate !== 0 && <EffectButton session={session} />}
                {rate !== 0 && hud.trip && hud.trip.shot !== 'Steady' && (
                    <button
                        aria-description={shotLabels[hud.trip.shot]}
                        onClick={() => session.selectShot('Steady')}
                    >
                        {isReveal(hud.trip.shot) ? 'Skip' : 'Steady'}
                    </button>
                )}
                {studio.room && !testing && <QuickMessages room={studio.room} />}
                <TrialInstructions studio={studio} hud={hud} muted={sound.muted} replay={replay} />
            </div>
            <PlayNavigation controls={controls} world={world} />
        </>
    );
}

function TrialPlacement({ props, session }: PlaySession.PlayControls) {
    const { studio, returnToPlay } = props;
    const { testing, draft, editing, world } = studio.snapshot();
    const room = studio.room;
    const action = useMemo(
        () => editing && draft && !room && !world.game ? revisionAction(world, editing, draft) : undefined,
        [draft, editing, room, world]
    );
    if (
        !draft || testing?.candidate !== draft || testing.libraryReturn ||
        room || world.game || action?.requiresUngroup || studio.unfinishedWork === 'Build'
    ) {
        return null;
    }
    if (action) {
        return (
            <small className="trial-instruction trial-revision">
                To keep it, go Back → {action.label}
                {action.destination && ' → Move here'}
            </small>
        );
    }
    const place = () => {
        session.input.clear();
        studio.finishTest(false);
        placeDraft(studio, draft, returnToPlay?.buildSpot(world));
    };
    return (
        <>
            <button className="primary trial-placement" onClick={place}>
                {placementLabel(studio, 'Place in world')}
            </button>
            {!draft.swim && !draft.swimDesign && !draft.behavior && !draft.abilities?.enabled.length && (
                <small className="trial-instruction">Preview moves via Back → Play in world → Customise</small>
            )}
        </>
    );
}

function DrawButton({ props, session }: PlaySession.PlayControls) {
    // freshPaper waits for a pending draft save. A world write or failed save needs to settle first.
    const { status, draftSaveFailed } = props.studio.snapshot();
    return (
        <button
            className="play-draw"
            aria-description="Start a new drawing"
            title="Start a new drawing"
            disabled={status !== 'Saved' || draftSaveFailed || props.studio.savingPlacement}
            onClick={() => {
                session.input.clear();
                session.remember();
                void props.studio.freshPaper();
            }}
        >
            <Plus aria-hidden="true" size={16} />Draw
        </button>
    );
}

function PlayMenu(controls: PlaybackControls) {
    const { props, session, rate } = controls;
    const { hud, input } = session;
    const [panel, show] = useState<'menu' | 'shots' | 'form'>();
    const close = () => show(undefined);
    const trigger = useRef<HTMLButtonElement>(null);
    const restore = useRef<HTMLButtonElement>(null);
    const previous = useRef(controls.quiet);
    useLayoutEffect(() => {
        if (previous.current !== controls.quiet) {
            previous.current = controls.quiet;
            (controls.quiet ? restore : trigger).current?.focus();
        }
    }, [controls.quiet]);
    return (
        <>
            <button
                ref={trigger}
                aria-label="Play menu"
                title="Play menu"
                aria-haspopup="dialog"
                onClick={(event) => {
                    event.currentTarget.focus();
                    show('menu');
                }}
            >
                <Menu />
            </button>
            {controls.quiet && <button ref={restore} onClick={() => controls.setMinimal(false)}>Show tools</button>}
            {panel === 'menu' && <PlayOptions {...controls} close={close} show={show} />}
            {panel === 'form' && <DrawingForm studio={props.studio} session={session} close={close} />}
            {panel === 'shots' && hud.trip && rate !== 0 && (
                <TripShots
                    trip={hud.trip}
                    select={session.selectShot}
                    input={input}
                    objects={props.studio.snapshot().world.objects}
                    focus={hud.focus}
                    close={close}
                />
            )}
        </>
    );
}

export interface PlayOptionsProps extends PlaybackControls {
    readonly close: () => void;
    readonly show: (panel: 'shots' | 'form') => void;
}

function PlayOptions(controls: PlayOptionsProps) {
    const { props, session, rate, close } = controls;
    const dialog = usePlayDialog(session.input);
    const { world } = props.studio.snapshot();
    const occupied = world.objects.find((item) => item.id === session.hud.occupied);
    const onFoot = rate !== 0 && session.onFoot;
    return (
        <dialog
            ref={dialog}
            aria-label="Play menu"
            className="play-options"
            onCancel={close}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <div className="row">
                <strong>Play menu</strong>
                <Mute />
                <button onClick={close}>Close</button>
            </div>
            <div className="play-menu-content">
                {rate !== 0 && <CameraTools controls={controls} inGame={!!world.game} />}
                {rate !== 0 && occupied && !occupied.abilities?.rideable && (
                    <>
                        {!session.hud.prompt.startsWith('Exit ') && (
                            <span className="cargo-prompt">{session.hud.prompt}</span>
                        )}
                        <button
                            onClick={() => {
                                session.exitVehicle(occupied.id);
                                close();
                            }}
                        >
                            Exit {occupied.name}
                        </button>
                    </>
                )}
                <PlaySpeed {...controls} />
                {onFoot && <ExplorerGestures {...controls} />}
                <PlayTools {...controls} onFoot={onFoot} />
                {!props.studio.room && !world.game && isLittleFjordVillage(world) && <VillageHints />}
                <button
                    className="play-reset"
                    onClick={() => {
                        close();
                        controls.replay();
                    }}
                >
                    <RotateCcw /> Reset
                </button>
            </div>
        </dialog>
    );
}

function PlayNavigation(
    { controls, world }: {
        readonly controls: PlaybackControls;
        readonly world: FjordWorld;
    }
) {
    const { canAdjust, session, props, rate } = controls;
    const { input, hud } = session;
    const { studio } = props;
    return (
        <div className="hud play-navigation">
            {canAdjust && !controls.quiet && !world.game && rate !== 0 && (
                <ExplorationMap
                    input={input}
                    world={world}
                    navigation={input.navigation}
                    swim={canSwimNearby(input.view)
                        ? { cue: 'Swim to…', near: session.swimNear }
                        : undefined}
                />
            )}
            {session.companion && (rate !== 0 || session.companion.forgetFailed) && (
                <DrawingInvitation studio={studio} input={input} remember={session.remember}>
                    <CompanionMenu
                        idea={hud.shore?.id}
                        canvas={props.canvas}
                        scene={props.scene}
                        state={session.companion}
                    />
                </DrawingInvitation>
            )}
            {canAdjust && session.resident && rate !== 0 && (
                <InviteResident
                    name={session.resident}
                    objects={world.objects}
                    input={input}
                    invite={session.invite}
                    invitedTo={hud.invitedTo}
                />
            )}
        </div>
    );
}

function CameraTools({ controls, inGame }: { readonly controls: PlayOptionsProps; readonly inGame: boolean; }) {
    const { props, session, close } = controls;
    return (
        <div className="play-tools" role="group" aria-label="Playback and camera">
            <button
                onClick={() => {
                    controls.speed(0);
                    close();
                }}
            >
                Pause
            </button>
            {controls.pilotingBridge && <DrawButton {...controls} />}
            {!inGame && !controls.quiet && (
                <button
                    onClick={() => {
                        controls.setMinimal(true);
                        close();
                    }}
                >
                    Quiet view
                </button>
            )}
            <PhotoMode canvas={props.canvas} scene={props.scene} from="menu" />
            {session.hud.trip?.shot === 'Steady' && (
                <button
                    aria-haspopup="dialog"
                    onClick={() => controls.show('shots')}
                >
                    <Camera /> Shots
                </button>
            )}
        </div>
    );
}

function VillageHints() {
    return (
        <details>
            <summary>Village hints</summary>
            <p>
                Cross to the market any way you like. Look left for the owl. Reach its branch and land on dry ground.
            </p>
            <p>
                Try a bell near the giant or bring your own music. Follow tracks beyond the tree. Bring the hare to the
                workshop.
            </p>
        </details>
    );
}
