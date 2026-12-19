import {
    House,
    PawPrint,
    Sparkles,
    WandSparkles
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { adventureMovement } from '../../play/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { growthStage, type CompanionBond } from '../../world/companion-choice.ts';
import { MovementPicker } from '../../world/launch/movement-picker.tsx';
import { portalLabel } from '../../world/studio-view.ts';
import { CompanionTricks } from '../companion-tricks.tsx';
import { HomeBuilder } from '../home-builder.tsx';
import { HomeWelcome, homeWelcome } from '../home-welcome.tsx';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { CompanionFriend } from './companion-friend.tsx';
import { DrawTogether } from './draw-together.tsx';
import { MyFriends } from './my-friends.tsx';
import { NeighbourGame } from './neighbour-game.tsx';
import { registerActorTap } from './register-actor-tap.ts';

import { sharedGreeting, useIntroductions, type Visit } from './use-introductions.ts';
import './companion-menu.css';

type CareTool = 'friends' | 'play' | 'friend' | 'tricks' | 'home' | 'welcome' | 'forget';
interface ProfileProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
    readonly close: () => void;
    readonly open: (tool: CareTool) => void;
}

function useCareNavigation({ state, canvas, scene }: CompanionMenuProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const paw = useRef<HTMLButtonElement>(null);
    const visitor = state.forgetFailed ? undefined : state.visitor;
    const showCare = useCallback(() => {
        paw.current?.focus();
        dialog.current?.querySelector('details[open]')?.removeAttribute('open');
        dialog.current?.showModal();
        dialog.current?.scrollTo(0, 0);
    }, []);
    useEffect(() => {
        if (visitor) {
            return registerActorTap(canvas, (point) => {
                if (scene.hitsCompanion(point, visitor)) {
                    showCare();
                }
            });
        }
    }, [canvas, scene, visitor, showCare]);

    const [panel, open] = useState<CareTool>();
    const previous = useRef<CareTool>(undefined);
    const scroll = useRef(0);
    useLayoutEffect(() => {
        const node = dialog.current;
        if (!node?.open) {
            return;
        }
        if (!panel && previous.current) {
            const trigger = node.querySelector<HTMLButtonElement>('[data-care="' + previous.current + '"]');
            const group = trigger?.closest('details');
            if (group) {
                group.open = true;
            }
            trigger?.focus({ preventScroll: true });
        }
        node.scrollTop = panel ? 0 : scroll.current;
        previous.current = panel;
    }, [panel]);
    function choose(tool: CareTool) {
        scroll.current = dialog.current?.scrollTop ?? 0;
        open(tool);
    }
    return { paw, showCare, dialog, panel, choose, back: () => open(undefined) };
}

interface CompanionMenuProps {
    readonly idea?: string;
    readonly canvas: HTMLCanvasElement;
    readonly scene: FjordScene;
    readonly state: NonNullable<ReturnType<typeof usePlayCompanion>>;
}

const conflictMessage = 'Friends changed in another tab. This change was not saved. Reload to see your saved friends.';

export function CompanionMenu(props: CompanionMenuProps) {
    const { state } = props;
    const { paw, showCare, dialog, panel, choose, back } = useCareNavigation(props);
    const { meeting, introduce, game, stop, stopVisit } = useIntroductions(props.scene, state, props.idea);
    const decorating = panel === 'home' && !state.forgetFailed && state.here ? state.drawing : undefined;
    const solo = state.forgetFailed ? undefined : state.solo;
    useLayoutEffect(() => {
        if (!decorating) {
            return;
        }
        const play = solo?.current;
        play?.decorateHome(decorating);
        return () => play?.decorateHome(undefined);
    }, [decorating, solo]);
    if (state.forgetFailed) {
        if (state.conflict) {
            return <div role="alert" className="forget-failed">{conflictMessage}</div>;
        }
        return (
            <div role="alert" className="forget-failed">
                Could not forget permanently.{' '}
                <button disabled={state.busy} onClick={() => void state.studio.companion.choose(undefined)}>
                    {state.busy ? 'Retrying…' : 'Retry'}
                </button>
            </div>
        );
    }
    return (
        <>
            <button
                ref={paw}
                aria-description={state.lesson ? 'Remember ' + state.lesson.name + '?' : undefined}
                aria-label="My companion"
                title="My companion"
                aria-haspopup="dialog"
                onClick={showCare}
            >
                <PawPrint />
                {state.waiting && 'Waiting for water'}
                {state.lesson && <span role="status">Remember {state.lesson.name}?</span>}
            </button>
            {meeting?.activity
                ? (
                    <div className="shared-greeting" role="status">
                        <span>
                            {meeting.activity === 'Ride'
                                ? 'A little lift'
                                : meeting.activity === 'Party'
                                ? 'Welcome · ' + meeting.resident.house?.roof
                                : meeting.activity === 'Copy'
                                ? 'Follow the leader'
                                : 'Our dance · ' + meeting.exchange?.trick.moves.join(' + ')}
                            {meeting.neighbours?.some((friend) => friend.watching) && ' · A shy friend watches'}
                        </span>
                        <button style={{ pointerEvents: 'auto' }} onClick={stopVisit}>
                            {meeting.activity === 'Ride'
                                ? 'Land now'
                                : meeting.activity === 'Party'
                                ? 'End party'
                                : meeting.activity === 'Copy'
                                ? 'Stop copying'
                                : 'Stop dance'}
                        </button>
                    </div>
                )
                : meeting && <Greeting state={state} meeting={meeting} />}
            {game && <NeighbourGame state={state} game={game} stop={stop} />}
            <dialog
                aria-label="My companion"
                ref={dialog}
                className="companion-menu"
                onFocusCapture={(event) => {
                    if (decorating) {
                        solo?.current?.decorateHome(event.target instanceof HTMLSelectElement ? 'Precise' : decorating);
                    }
                }}
                onKeyDown={(event) => event.stopPropagation()}
                onCancel={(event) => {
                    if (panel && !event.defaultPrevented) {
                        event.preventDefault();
                        back();
                    }
                }}
            >
                <CarePanel
                    state={state}
                    panel={panel}
                    introduce={introduce}
                    close={() => dialog.current?.close()}
                    open={choose}
                    back={back}
                />
                {!panel && state.onFoot && !state.adventure && <DrawTogether close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}

interface GreetingProps {
    readonly state: ProfileProps['state'];
    readonly meeting: NonNullable<ReturnType<typeof useIntroductions>['meeting']>;
}

function Greeting({ state, meeting }: GreetingProps) {
    const resident = state.world.objects.find((item) => item.id === meeting.resident.object);
    return (
        <div role="status" className="shared-greeting">
            {state.drawing && <Thumbnail fit item={state.drawing} />}
            <span>
                {meeting.exchange
                    ? (
                        <strong>
                            {meeting.exchange.resident ? 'Host' : 'Guest'} shows {meeting.exchange.trick.name} ·{' '}
                            {meeting.exchange.resident ? 'guest' : 'host'} answers
                        </strong>
                    )
                    : (
                        <>
                            {meeting.first ? 'First meeting' : 'Friends again'} ·{' '}
                            <strong>{sharedGreeting(meeting.guest, meeting.resident).label}</strong>
                        </>
                    )}
            </span>
            {resident && <Thumbnail fit item={resident} />}
        </div>
    );
}

interface CarePanelProps extends ProfileProps {
    readonly introduce: (friend: CompanionBond, activity?: Visit) => boolean;
    readonly panel: CareTool | undefined;
    readonly back: () => void;
}

function CarePanel({ state, panel, back, close, open, introduce }: CarePanelProps) {
    const { bond, studio, drawing, busy } = state;
    const growth = growthStage(bond);
    const display = useMemo(() => drawing && growth ? { ...drawing, growth } : drawing, [drawing, growth]);
    if (panel === 'friends') {
        return (
            <>
                <SaveNotice state={state} />
                <MyFriends introduce={introduce} state={state} close={close} back={back} />
            </>
        );
    }
    if (panel === 'forget') {
        return (
            <>
                <strong>Forget {drawing?.name ?? 'your companion'}?</strong>
                <p id="forget-loss">
                    This permanently clears movement, personality, favourites, growth, tricks and the house on this
                    device. The drawing stays at home.
                </p>
                <button
                    disabled={busy}
                    className="forget-companion"
                    aria-describedby="forget-loss"
                    onClick={() => {
                        close();
                        back();
                        void studio.companion.choose(undefined);
                    }}
                >
                    Confirm forget companion
                </button>
                <button autoFocus className="primary" onClick={back}>Keep companion</button>
            </>
        );
    }
    if (!panel || !display) {
        return <CompanionProfile state={state} close={close} open={open} />;
    }
    const props = { drawing: display, choice: studio.companion, bond, busy, back };
    if (panel === 'tricks') {
        return <CompanionTricks {...props} />;
    }
    if (panel === 'home') {
        return <HomeBuilder {...props} pictures={state.world.objects} />;
    }
    if (panel === 'welcome') {
        const welcome = !state.adventure && homeWelcome(bond);
        return welcome
            ? (
                <HomeWelcome
                    drawing={display}
                    {...welcome}
                    back={back}
                    skip={() => {
                        close();
                        back();
                    }}
                />
            )
            : <CompanionProfile state={state} close={close} open={open} />;
    }
    return (
        <CompanionFriend
            {...props}
            startPlaying={panel === 'play'}
            level={studio.graphics.level}
            encounter={state.encounter}
        />
    );
}

function CompanionProfile({ state, close, open }: ProfileProps) {
    const { bond, busy, studio, home, drawing, worlds } = state;
    return (
        <>
            <div className="row">
                <button data-care="friends" onClick={() => open('friends')}>
                    <PawPrint />My friends
                </button>
                <button onClick={close}>Close</button>
            </div>
            {home && drawing
                ? (
                    <>
                        <CareActions state={state} open={open} />
                        {state.lesson && (
                            <div className="row">
                                <button
                                    disabled={busy}
                                    onClick={() => {
                                        if (state.lesson) {
                                            void studio.companion.choose({
                                                ...bond,
                                                tricks: [...bond.tricks ?? [], state.lesson]
                                            });
                                        }
                                    }}
                                >
                                    Remember {state.lesson.name}
                                </button>
                                <button disabled={state.busy} onClick={state.dismissLesson}>Skip lesson</button>
                            </div>
                        )}
                        {!state.adventure && homeWelcome(bond) && (
                            <button
                                data-care="welcome"
                                onClick={() => open('welcome')}
                            >
                                Welcome home
                            </button>
                        )}
                        <TravelStatus state={state} />
                        <p>Home · {portalLabel(home, worlds)}</p>
                        <div className="companion-tools">
                            <button
                                disabled={busy}
                                onClick={() => void studio.companion.choose({ ...bond, travelling: !bond.travelling })}
                            >
                                {bond.travelling ? 'Send home' : 'Come along'}
                            </button>
                            {!state.here && !state.adventure && (
                                <button
                                    disabled={busy}
                                    onClick={() => {
                                        close();
                                        void studio.visitCompanionHome();
                                    }}
                                >
                                    Visit their world
                                </button>
                            )}
                        </div>
                    </>
                )
                : <p role="status">Home drawing unavailable. Restore it or choose another companion.</p>}
            <SaveNotice state={state} />
            <details className="manage-companion">
                <summary
                    role="button"
                    aria-disabled={busy}
                    onClick={(event) => {
                        if (busy) {
                            event.preventDefault();
                        }
                    }}
                >
                    Manage
                </summary>
                <button disabled={busy} data-care="forget" className="forget-companion" onClick={() => open('forget')}>
                    Forget companion
                </button>
            </details>
        </>
    );
}

function SaveNotice({ state }: Pick<ProfileProps, 'state'>) {
    const { temporary, studio, busy, bond } = state;
    return (
        <>
            {state.conflict ? <div role="alert">{conflictMessage}</div> : temporary && (
                <div role="alert">
                    This choice lasts for this session only.<button
                        disabled={busy}
                        onClick={() => void studio.companion.choose(bond)}
                    >
                        Retry saving
                    </button>
                </div>
            )}
        </>
    );
}

function TravelStatus({ state }: { readonly state: ProfileProps['state']; }) {
    const { bond, busy, visitor, studio, here, world, worlds, waiting } = state;
    const choice = studio.companion;
    const movement = bond.movement ?? 'Ground';
    return (
        <>
            {state.adventure
                ? (
                    <p role="status">
                        {busy || !bond.travelling || !visitor
                            ? state.status
                            : 'Guiding you · ' +
                                adventureMovement(state.adventure, movement)}
                    </p>
                )
                : (
                    <>
                        <MovementPicker
                            movement={movement}
                            disabled={busy}
                            choose={(next) => {
                                if (movement !== next) {
                                    void choice.choose({ ...bond, movement: next });
                                }
                            }}
                        />
                        <p role="status">{state.status}</p>
                    </>
                )}
            {!here && visitor && bond.travelling && !waiting && <p>Visiting {portalLabel(world, worlds)}</p>}
        </>
    );
}

function CareActions({ state, open }: Pick<ProfileProps, 'state' | 'open'>) {
    const { drawing, bond } = state;
    if (!drawing) {
        return null;
    }
    return (
        <>
            <div className="companion-profile">
                <Thumbnail item={drawing} />
                <div>
                    <strong>{drawing.name}</strong>
                    <button aria-label="Personality" data-care="friend" onClick={() => open('friend')}>
                        Personality · {bond.personality ?? 'Curious'}
                    </button>
                </div>
            </div>
            <div className="companion-tools care-actions">
                <button data-care="play" className="primary" onClick={() => open('play')}>
                    <Sparkles />Play
                </button>
                {!state.adventure && (
                    <>
                        <button data-care="tricks" onClick={() => open('tricks')}>
                            <WandSparkles />Tricks
                        </button>
                        <button data-care="home" onClick={() => open('home')}>
                            <House />Decorate house
                        </button>
                    </>
                )}
            </div>
        </>
    );
}
