import { PawPrint } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { adventureFor } from '../games/create-adventure.ts';
import type { SoloPlay } from '../play/solo-play.ts';
import { adventureMovement } from '../play/travelling-companion.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { CompanionBond } from '../world/companion-choice.ts';
import { MovementPicker } from '../world/companion-movement.tsx';
import { portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { CompanionTricks } from './companion-tricks.tsx';
import './companion-menu.css';

interface CompanionSession {
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly solo: RefObject<SoloPlay | undefined>;
    readonly reset: number;
    readonly demo: boolean;
    readonly waitingForWater: boolean;
}

export function usePlayCompanion({ studio, scene, solo, reset, demo, waitingForWater }: CompanionSession) {
    const choice = studio.companion;
    const { bond, busy, temporary, forgetFailed } = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const { world, testing, worlds } = studio.snapshot();
    const adventure = adventureFor(world);
    const allowed = !demo && !studio.room && (!world.game || !!adventure) && !testing;
    const here = world.id === bond?.world;
    const home = here ? world : worlds.find((slot) => slot.id === bond?.world && !slot.game);
    const drawing = home?.objects.find((item) => item.id === bond?.object);
    const [present, setPresent] = useState(false);
    const travelling = bond?.travelling;
    const preference = bond?.movement;
    const previous = useRef(false);
    useEffect(() => {
        if (!allowed || !solo.current || (travelling === undefined && !previous.current)) {
            return;
        }
        const item = solo.current.setCompanion({
            home: drawing,
            travelling: travelling ?? false,
            here,
            movement: preference
        });
        previous.current = !!item;
        setPresent(!!item);
        const objects = item ? [...world.objects.filter((other) => other.id !== item.id), item] : world.objects;
        scene.show(objects, '', false);
    }, [allowed, solo, reset, travelling, preference, here, drawing, world, scene]);
    if (allowed && forgetFailed) {
        return { studio, forgetFailed, busy } as const;
    }
    if (!allowed || !bond) {
        return;
    }
    const waiting = bond.travelling && bond.movement === 'Swim' && waitingForWater && !!drawing;
    const status = companionStatus({ bond, busy, present, waiting });
    return {
        adventure,
        bond,
        busy,
        temporary,
        drawing,
        home,
        present,
        studio,
        here,
        forgetFailed,
        world,
        worlds,
        waiting,
        status
    };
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
    const [teaching, teach] = useState(false);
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
    const { bond, busy, drawing, studio } = state;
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
                onClose={() => teach(false)}
            >
                {teaching && drawing && !state.adventure
                    ? (
                        <CompanionTricks
                            drawing={drawing}
                            choice={studio.companion}
                            bond={bond}
                            busy={busy}
                            back={() => teach(false)}
                        />
                    )
                    : (
                        <CompanionProfile
                            state={state}
                            close={() => dialog.current?.close()}
                            teach={() => teach(true)}
                        />
                    )}
            </dialog>
        </>
    );
}

interface ProfileProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
    readonly close: () => void;
    readonly teach: () => void;
}
function CompanionProfile({ state, close, teach }: ProfileProps) {
    const { bond, busy, temporary, home, drawing, present, studio, here, world, worlds, waiting } = state;
    const choice = studio.companion;
    const movement = bond.movement ?? 'Ground';
    return (
        <>
            <div className="row">
                <strong>My companion</strong>
                <button onClick={() => close()}>Close</button>
            </div>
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
                        {!here && present && bond.travelling && !waiting && <p>Visiting {portalLabel(world, worlds)}
                        </p>}
                        {!state.adventure && <button onClick={teach}>Teach &amp; play</button>}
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
            {temporary && <small role="alert">This choice lasts for this session only.</small>}
            <small>
                Forgetting leaves the drawing at home.{!!bond.tricks?.length &&
                    ' It clears all learned tricks.'}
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
