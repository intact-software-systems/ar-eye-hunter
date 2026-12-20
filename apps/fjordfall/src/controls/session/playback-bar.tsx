import {
    Camera,
    Menu,
    RotateCcw,
    Volume2,
    VolumeX
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { effectRadius, type RainbowBridgeControl } from '../../abilities/world-effect.ts';
import { isLittleFjordVillage } from '../../games/little-fjord-village.ts';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import { explorerGestures } from '../../play/explorer-gesture.ts';
import { bridgeReach } from '../../play/rainbow-bridge.ts';
import { isReveal } from '../../play/trip-camera.ts';
import { useResidentChoice } from '../../terrain/resident-choice.tsx';
import { HomeButton } from '../actions/home-button.tsx';
import { PlayControls, TrialInstructions } from '../actions/session-bar.tsx';
import { PhotoMode } from '../album/photo-mode.tsx';
import { shotLabels, TripShots } from '../album/trip-shots.tsx';
import { CompanionMenu } from '../encounters/companion-menu.tsx';
import { DrawingInvitation } from '../encounters/draw-together.tsx';
import { InviteResident } from '../encounters/invite-resident.tsx';
import { ExplorationMap } from '../map/exploration-map.tsx';
import type * as PlaySession from '../play-session.tsx';
import { useExplorer, useSoundSettings } from '../settings/device-settings.tsx';
import { DrawingForm } from './drawing-form.tsx';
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
                    <DrawButton {...controls} />
                )}
                {props.backHome
                    ? <button onClick={props.backHome}>Back home</button>
                    : !controls.quiet && (
                        <PlayControls studio={studio} input={input} reset={canAdjust ? undefined : reset} />
                    )}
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
            <div className="hud play-navigation">
                {canAdjust && !controls.quiet && !world.game && rate !== 0 && (
                    <ExplorationMap input={input} world={world} navigation={input.navigation} />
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
        </>
    );
}

function DrawButton({ props, session }: PlaySession.PlayControls) {
    return (
        <button
            className="play-draw"
            onClick={() => {
                session.input.clear();
                session.remember();
                void props.studio.freshPaper();
            }}
        >
            Draw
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

interface PlayOptionsProps extends PlaybackControls {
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
            {rate !== 0 && (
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
                    {!world.game && !controls.quiet && (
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
            )}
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
            {!props.studio.room && !world.game && isLittleFjordVillage(world) && (
                <details>
                    <summary>Village hints</summary>
                    <p>
                        Cross to the market any way you like. Look left for the owl. Reach its branch and land on dry
                        ground.
                    </p>
                    <p>
                        Try a bell near the giant or bring your own music. Follow tracks beyond the tree. Bring the hare
                        to the workshop.
                    </p>
                </details>
            )}
            <button
                className="play-reset"
                onClick={() => {
                    close();
                    controls.replay();
                }}
            >
                <RotateCcw /> Reset
            </button>
        </dialog>
    );
}

function PlaySpeed({ rate, speed, close }: PlayOptionsProps) {
    return (
        <label>
            Play speed
            <select
                value={rate}
                onChange={(event) => {
                    const next = event.target.value;
                    speed(next === '0' ? 0 : next === '0.25' ? .25 : 1);
                    close();
                }}
            >
                <option value="1">1×</option>
                <option value="0.25">¼× Slow</option>
                <option value="0">Freeze</option>
            </select>
        </label>
    );
}

function ExplorerGestures({ session, close }: PlayOptionsProps) {
    return (
        <div className="row" role="group" aria-label="Explorer gestures">
            {explorerGestures.map((name) => (
                <button
                    key={name}
                    onClick={() => {
                        session.gesture(name);
                        close();
                    }}
                >
                    {name}
                </button>
            ))}
        </div>
    );
}

function FormButton({ session, close, show }: PlayOptionsProps) {
    if (!session.currentForm()) {
        return <button aria-haspopup="dialog" onClick={() => show('form')}>Become a drawing</button>;
    }
    function restore() {
        session.become(undefined);
        close();
    }
    return <button onClick={restore}>Be myself</button>;
}

function PlayTools(controls: PlayOptionsProps & { readonly onFoot: boolean; }) {
    const { props, onFoot } = controls;
    const residents = useResidentChoice();
    const { explorer } = useExplorer();
    const { world } = props.studio.snapshot();
    return (
        <div className="play-tools">
            {onFoot && explorer.greeting && (
                <button
                    onClick={() => {
                        const pair = explorer.greeting;
                        if (!pair) {
                            return;
                        }
                        controls.session.gesture(pair.move);
                        const companion = controls.session.companion;
                        if (companion && !companion.forgetFailed && companion.visitor) {
                            props.scene.greetCompanion(companion.visitor, pair.answer);
                        }
                        controls.close();
                    }}
                >
                    My greeting
                </button>
            )}
            {onFoot && <FormButton {...controls} />}
            {onFoot && !world.game && explorer.wear?.Wings && !controls.session.currentForm() && (
                <button
                    onClick={() => {
                        controls.watch('Fly');
                        controls.session.input.winged = true;
                        controls.close();
                    }}
                >
                    Fly with wings
                </button>
            )}
            {residents.eligible && (
                <button
                    disabled={residents.busy}
                    onClick={() => residents.setWorld(world.id, !residents.visible)}
                >
                    {residents.visible ? 'Hide residents' : 'Show residents'}
                </button>
            )}
        </div>
    );
}

function Mute() {
    const { sound, busy, change } = useSoundSettings();
    return (
        <button
            aria-label="Mute"
            className="play-mute"
            aria-pressed={sound.muted}
            disabled={busy}
            onClick={() => change({ ...sound, muted: !sound.muted })}
        >
            {sound.muted ? <VolumeX /> : <Volume2 />}
            <span>{sound.muted ? 'Unmute' : 'Mute'}</span>
        </button>
    );
}

function EffectButton({ session }: { readonly session: PlaySession.PlayControls['session']; }) {
    const control = session.hud.effect;
    if (!control) {
        return null;
    }
    if (control.kind === 'Rainbow bridge') {
        return <BridgeButton session={session} control={control} />;
    }
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    return (
        <button
            className="effect-button"
            aria-label={label}
            aria-description={control.name + ' · ' + effectRadius + ' m radius · ' + control.seconds + ' s'}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.name}</small>
            <small>{effectRadius} m radius · {control.seconds} s</small>
        </button>
    );
}

function BridgeButton(
    { session, control }: {
        readonly session: PlaySession.PlayControls['session'];
        readonly control: RainbowBridgeControl;
    }
) {
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    const extent = control.bridge ? Math.ceil(control.bridge.length) + ' m' : bridgeReach + ' m reach';
    const hint = control.issue || (control.active ? 'Safe to stop here.' : 'Face across the gap and tap Start.');
    return (
        <button
            className="effect-button crossing-button"
            aria-label={label}
            aria-description={[control.name, control.direction, extent, 'Until Stop', hint].join(' · ')}
            disabled={!!control.issue}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.direction} · {extent}</small>
            <small>Until Stop</small>
            <b>{hint}</b>
        </button>
    );
}
