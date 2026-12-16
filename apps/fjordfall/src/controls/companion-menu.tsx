import { PawPrint } from 'lucide-react';
import {
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type RefObject
} from 'react';
import { adventureFor } from '../games/create-adventure.ts';
import type { SoloPlay } from '../play/solo-play.ts';
import { adventureMovement } from '../play/travelling-companion.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { fitInsideHouse } from '../scene/companion-house.ts';
import { companionEncounter, companionReaction } from '../scene/companion-reaction.ts';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { growthStage, type CompanionBond } from '../world/companion-choice.ts';
import { MovementPicker } from '../world/companion-movement.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { CompanionFriend } from './companion-friend.tsx';
import { CompanionTricks } from './companion-tricks.tsx';
import { HomeBuilder } from './home-builder.tsx';
import './companion-menu.css';

interface CompanionSession {
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly solo: RefObject<SoloPlay | undefined>;
    readonly reset: number;
    readonly demo: boolean;
    readonly waitingForWater: boolean;
}

export function usePlayCompanion(session: CompanionSession) {
    const { studio, scene, reset, demo, waitingForWater } = session;
    const choice = studio.companion;
    const memory = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const { bond, busy, forgetFailed } = memory;
    const { world, testing, worlds } = studio.snapshot();
    const adventure = adventureFor(world);
    const allowed = !demo && !studio.room && (!world.game || !!adventure) && !testing;
    const here = world.id === bond?.world;
    const home = here ? world : worlds.find((slot) => slot.id === bond?.world && !slot.game);
    const drawing = home?.objects.find((item) => item.id === bond?.object);

    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const visitor = useVisitor(session, { allowed, here, drawing, bond, adventure });
    const present = !!visitor;
    const waiting = !!travelling && preference === 'Swim' && waitingForWater && !!drawing;
    const encounter = companionEncounter({
        travelling: !!travelling,
        waiting,
        present,
        adventure: !!adventure,
        resident: !!scene.nearResident,
        here
    });
    const personality = bond?.personality ?? 'Curious';
    useEffect(() => {
        if (allowed && visitor && !waiting) {
            return scene.greetCompanion(visitor, companionReaction(personality, encounter));
        }
    }, [scene, allowed, visitor, waiting, personality, encounter, reset, world, travelling]);
    if (allowed && forgetFailed) {
        return { studio, forgetFailed, busy, drawing: undefined } as const;
    }
    if (!allowed || !bond) {
        return;
    }

    const location = { drawing, home, here, world, worlds, encounter };
    const status = companionStatus({ bond, busy, present, waiting });
    return {
        adventure,
        bond,
        busy,
        temporary: memory.temporary,
        ...location,
        present,
        studio,
        forgetFailed,
        waiting,
        status
    };
}

interface Visit {
    readonly allowed: boolean;
    readonly here: boolean;
    readonly drawing: WorldObject | undefined;
    readonly bond: CompanionBond | undefined;
    readonly adventure: ReturnType<typeof adventureFor>;
}
function useVisitor(
    { studio, solo, scene, reset }: CompanionSession,
    { allowed, here, drawing, bond, adventure }: Visit
) {
    const { world } = studio.snapshot();
    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const house = bond?.house;
    useEffect(() => {
        if (allowed && !adventure && here && drawing && house) {
            return scene.placeCompanionHome(drawing, house);
        }
    }, [allowed, adventure, here, drawing, house, scene]);
    const restingInside = !!house && here && !travelling;
    const [visit, setVisit] = useState<{ world: typeof world; item: WorldObject | undefined; }>();
    const growth = bond && growthStage(bond);
    const active = useRef(false);
    useEffect(() => {
        if (!allowed || !solo.current || (travelling === undefined && !active.current)) {
            return;
        }
        const item = solo.current.setCompanion({
            home: drawing,
            travelling: travelling ?? false,
            here,
            movement: preference
        });
        active.current = !!item;
        setVisit({ world, item });
    }, [allowed, solo, reset, travelling, preference, here, drawing, world]);
    useEffect(() => {
        if (!allowed || visit?.world !== world) {
            return;
        }
        const { item } = visit;
        const model = item && restingInside ? fitInsideHouse(item, growth) : item;
        const display = model && growth ? { ...model, growth } : model;
        scene.show(
            display ? [...world.objects.filter((other) => other.id !== display.id), display] : world.objects,
            '',
            false
        );
    }, [allowed, scene, visit, restingInside, growth, world]);
    return visit?.world === world ? visit.item?.id : undefined;
}

interface CompanionStatus {
    readonly bond: CompanionBond;
    readonly busy: boolean;
    readonly present: boolean;
    readonly waiting: boolean;
}

function companionStatus({ bond, busy, present, waiting }: CompanionStatus) {
    if (busy) {
        return 'Saving…';
    }
    if (!bond.travelling) {
        return 'At home';
    }
    if (waiting) {
        return 'Waiting for water. Try deep water in Archipelago or choose Ground or Fly.';
    }
    if (!present) {
        return 'No space nearby. Try again in a clear spot.';
    }
    return bond.movement === 'Fly'
        ? 'Flying with you'
        : bond.movement === 'Swim'
        ? 'Swimming with you'
        : 'Following you';
}

export function CompanionMenu({ state }: { readonly state: NonNullable<ReturnType<typeof usePlayCompanion>>; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const growth = 'bond' in state ? growthStage(state.bond) : undefined;
    const display = useMemo(() => state.drawing && growth ? { ...state.drawing, growth } : state.drawing, [
        state.drawing,
        growth
    ]);
    const [panel, open] = useState<'profile' | 'tricks' | 'home' | 'friend'>('profile');
    if (state.forgetFailed) {
        return (
            <div role="alert" className="forget-failed">
                Could not forget permanently.{' '}
                <button disabled={state.busy} onClick={() => void state.studio.companion.choose(undefined)}>
                    {state.busy ? 'Retrying…' : 'Retry'}
                </button>
            </div>
        );
    }
    const Editor = panel === 'tricks' ? CompanionTricks : panel === 'friend' ? CompanionFriend : HomeBuilder;
    const { bond, busy, studio } = state;
    return (
        <>
            <button aria-label="My companion" title="My companion" onClick={() => dialog.current?.showModal()}>
                <PawPrint />
                {state.waiting && 'Waiting for water'}
            </button>
            <dialog
                aria-label="My companion"
                ref={dialog}
                className="companion-menu"
                onKeyDown={(event) => event.stopPropagation()}
                onClose={() => open('profile')}
            >
                {panel !== 'profile' && display && (!state.adventure || panel === 'friend')
                    ? (
                        <Editor
                            drawing={display}
                            choice={studio.companion}
                            level={studio.graphics.level}
                            encounter={state.encounter}
                            bond={bond}
                            busy={busy}
                            back={() => open('profile')}
                        />
                    )
                    : (
                        <CompanionProfile
                            state={state}
                            close={() => dialog.current?.close()}
                            friend={() => open('friend')}
                            teach={() => open('tricks')}
                            build={() => open('home')}
                        />
                    )}
            </dialog>
        </>
    );
}

interface ProfileProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
    readonly close: () => void;
    readonly friend: () => void;
    readonly build: () => void;
    readonly teach: () => void;
}
function TravelStatus({ state }: { readonly state: ProfileProps['state']; }) {
    const { bond, busy, present, studio, here, world, worlds, waiting } = state;
    const choice = studio.companion;
    const movement = bond.movement ?? 'Ground';
    return (
        <>
            {state.adventure
                ? (
                    <p role="status">
                        {busy || !bond.travelling || !present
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
            {!here && present && bond.travelling && !waiting && <p>Visiting {portalLabel(world, worlds)}</p>}
        </>
    );
}
function CompanionActions({ state, close, teach, build, friend }: ProfileProps) {
    const { bond, busy, home, drawing, studio, here, worlds } = state;
    const choice = studio.companion;
    return (
        <>
            {home && drawing
                ? (
                    <>
                        <div className="companion-profile">
                            <Thumbnail item={drawing} />
                            <div>
                                <strong>{drawing.name}</strong>
                                <p>Home · {portalLabel(home, worlds)}</p>
                            </div>
                        </div>
                        <TravelStatus state={state} />
                        <button aria-label="Personality" onClick={friend}>
                            Personality · {bond.personality ?? 'Curious'}
                        </button>
                        {!state.adventure && (
                            <div className="companion-tools">
                                <button onClick={teach}>Teach &amp; play</button>
                                <button disabled={busy} onClick={build}>
                                    {bond.house ? 'Edit home' : 'Build home'}
                                </button>
                            </div>
                        )}
                        <button
                            disabled={busy}
                            className="primary"
                            onClick={() => void choice.choose({ ...bond, travelling: !bond.travelling })}
                        >
                            {bond.travelling ? 'Send home' : 'Come along'}
                        </button>
                        {!here && !state.adventure && (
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
                    </>
                )
                : (
                    <p role="status">
                        Home drawing unavailable. Restore it or choose another companion.
                    </p>
                )}
        </>
    );
}
function CompanionProfile(props: ProfileProps) {
    const { state, close } = props;
    const { bond, busy, temporary, studio } = state;
    const choice = studio.companion;

    return (
        <>
            <div className="row">
                <strong>My companion</strong>
                <button onClick={() => close()}>Close</button>
            </div>
            <CompanionActions {...props} />
            {temporary && (
                <div role="alert">
                    This choice lasts for this session only.<button
                        disabled={busy}
                        onClick={() => void choice.choose(bond)}
                    >
                        Retry saving
                    </button>
                </div>
            )}
            <small>
                Forgetting clears personality, favourites, tricks and the house. The drawing stays at home.
            </small>
            <button
                disabled={busy}
                onClick={() => {
                    close();
                    void choice.choose(undefined);
                }}
            >
                Forget companion
            </button>
        </>
    );
}
