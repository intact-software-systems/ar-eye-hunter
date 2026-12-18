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
import { companionId } from '../../world/decode-stored-bond.ts';
import { MovementPicker } from '../../world/launch/movement-picker.tsx';
import { portalLabel } from '../../world/studio-view.ts';
import { CompanionTricks } from '../companion-tricks.tsx';
import { HomeBuilder } from '../home-builder.tsx';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { CompanionFriend } from './companion-friend.tsx';
import { registerActorTap } from './register-actor-tap.ts';

import './companion-menu.css';

type CareTool = 'friends' | 'play' | 'friend' | 'tricks' | 'home' | 'forget';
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
        node.scrollTop = panel ? 0 : scroll.current;
        if (!panel && previous.current) {
            node.querySelector<HTMLButtonElement>('[data-care="' + previous.current + '"]')?.focus({
                preventScroll: true
            });
        }
        previous.current = panel;
    }, [panel]);
    function choose(tool: CareTool) {
        scroll.current = dialog.current?.scrollTop ?? 0;
        open(tool);
    }
    return { paw, showCare, dialog, panel, choose, back: () => open(undefined) };
}

interface CompanionMenuProps {
    readonly canvas: HTMLCanvasElement;
    readonly scene: FjordScene;
    readonly state: NonNullable<ReturnType<typeof usePlayCompanion>>;
}

const conflictMessage = 'Friends changed in another tab. This change was not saved. Reload to see your saved friends.';

export function CompanionMenu(props: CompanionMenuProps) {
    const { state } = props;
    const { paw, showCare, dialog, panel, choose, back } = useCareNavigation(props);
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
                aria-label="My companion"
                title="My companion"
                aria-haspopup="dialog"
                onClick={showCare}
            >
                <PawPrint />
                {state.waiting && 'Waiting for water'}
            </button>
            <dialog
                aria-label="My companion"
                ref={dialog}
                className="companion-menu"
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
                    close={() => dialog.current?.close()}
                    open={choose}
                    back={back}
                />
            </dialog>
        </>
    );
}

interface CarePanelProps extends ProfileProps {
    readonly panel: CareTool | undefined;
    readonly back: () => void;
}

function CarePanel({ state, panel, back, close, open }: CarePanelProps) {
    const { bond, studio, drawing, busy } = state;
    const growth = growthStage(bond);
    const display = useMemo(() => drawing && growth ? { ...drawing, growth } : drawing, [drawing, growth]);
    if (panel === 'friends') {
        return <MyFriends state={state} close={close} back={back} />;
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
        return <HomeBuilder {...props} />;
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

function MyFriends({ state, back, close }: Omit<CarePanelProps, 'open' | 'panel'>) {
    const { bond, friends, world, worlds, studio, busy } = state;
    return (
        <>
            <div className="row">
                <strong>My friends</strong>
                <button onClick={back}>Back</button>
            </div>
            {[bond, ...friends].map((friend) => {
                const home = friend.world === world.id
                    ? world
                    : worlds.find((slot) => slot.id === friend.world && !slot.game);
                const drawing = home?.objects.find((item) => item.id === friend.object);
                const current = friend === bond;
                function select() {
                    void studio.companion.choose({ ...friend, travelling: !!drawing });
                    back();
                }
                return (
                    <section className="companion-profile friend-card" key={companionId(friend)}>
                        {drawing && <Thumbnail fit item={drawing} />}
                        <div>
                            <strong>{drawing?.name ?? 'Drawing unavailable'}</strong>
                            <span>
                                {friend.personality ?? 'Curious'} ·{' '}
                                {home ? portalLabel(home, worlds) : 'Home unavailable'}
                            </span>
                            {current
                                ? <span role="status">Current companion</span>
                                : (
                                    <button disabled={busy} onClick={select}>
                                        {drawing ? 'Come along' : 'Select friend'}
                                    </button>
                                )}
                        </div>
                    </section>
                );
            })}
            {!state.adventure && (
                <>
                    <button
                        className="primary"
                        disabled={busy}
                        onClick={() => {
                            close();
                            studio.mode('Draw');
                        }}
                    >
                        Make another friend
                    </button>
                    <small>Draw, then choose Make 3D → Bring to life → Companion.</small>
                </>
            )}
        </>
    );
}

function CompanionProfile({ state, close, open }: ProfileProps) {
    const { bond, busy, temporary, studio, home, drawing, worlds } = state;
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
                                    Go home
                                </button>
                            )}
                        </div>
                    </>
                )
                : <p role="status">Home drawing unavailable. Restore it or choose another companion.</p>}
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
            <button disabled={busy} data-care="forget" className="forget-companion" onClick={() => open('forget')}>
                Forget companion
            </button>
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
                            <House />Home
                        </button>
                    </>
                )}
            </div>
        </>
    );
}
