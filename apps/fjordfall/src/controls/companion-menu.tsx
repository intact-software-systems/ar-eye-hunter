import { PawPrint } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { SoloPlay } from '../play/solo-play.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { MovementPicker } from '../world/companion-movement.tsx';
import { portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import './companion-menu.css';

interface CompanionSession {
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly solo: RefObject<SoloPlay | undefined>;
    readonly reset: number;
    readonly demo: boolean;
}

export function usePlayCompanion({ studio, scene, solo, reset, demo }: CompanionSession) {
    const choice = studio.companion;
    const { bond, busy, temporary, forgetFailed } = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const { world, testing, worlds } = studio.snapshot();
    const allowed = !demo && !studio.room && !world.game && !testing;
    const here = world.id === bond?.world;
    const home = here ? world : worlds.find((slot) => slot.id === bond?.world && !slot.game);
    const drawing = home?.objects.find((item) => item.id === bond?.object);
    const [present, setPresent] = useState(false);
    const previous = useRef(false);
    useEffect(() => {
        if (!allowed || !solo.current || (!bond && !previous.current)) {
            return;
        }
        const item = solo.current.setCompanion(drawing, bond?.travelling ?? false, here, 'arrival', bond?.movement);
        previous.current = !!item;
        setPresent(!!item);
        const objects = item ? [...world.objects.filter((other) => other.id !== item.id), item] : world.objects;
        scene.show(objects, '', false);
    }, [allowed, solo, reset, bond, here, drawing, world, scene]);
    if (allowed && forgetFailed) {
        return { studio, forgetFailed, busy } as const;
    }
    if (!allowed || !bond) {
        return;
    }
    return { bond, busy, temporary, drawing, home, present, studio, here, forgetFailed, world, worlds };
}

export function CompanionMenu({ state }: { readonly state: NonNullable<ReturnType<typeof usePlayCompanion>>; }) {
    const dialog = useRef<HTMLDialogElement>(null);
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
    const { bond, busy, temporary, home, drawing, present, studio, here, world, worlds } = state;
    const choice = studio.companion;
    const movement = bond.movement ?? 'Ground';
    const action = movement === 'Fly' ? 'Flying with you' : movement === 'Swim' ? 'Swimming with you' : 'Following you';
    return (
        <>
            <button aria-label="My companion" title="My companion" onClick={() => dialog.current?.showModal()}>
                <PawPrint />
            </button>
            <dialog aria-label="My companion" ref={dialog} className="companion-menu">
                <div className="row">
                    <strong>My companion</strong>
                    <button onClick={() => dialog.current?.close()}>Close</button>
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
                            <MovementPicker
                                movement={movement}
                                disabled={busy}
                                choose={(next) => {
                                    if (movement !== next) {
                                        void choice.choose({ ...bond, movement: next });
                                    }
                                }}
                            />
                            <p role="status">
                                {!bond.travelling
                                    ? 'At home'
                                    : present
                                    ? action
                                    : 'No space nearby. Try again in a clear spot.'}
                            </p>
                            {!here && present && bond.travelling && <p>Visiting {portalLabel(world, worlds)}</p>}
                            <button
                                disabled={busy}
                                className="primary"
                                onClick={() => void choice.choose({ ...bond, travelling: !bond.travelling })}
                            >
                                {bond.travelling ? 'Send home' : 'Come along'}
                            </button>
                            {!here && (
                                <button
                                    disabled={busy}
                                    onClick={() => {
                                        dialog.current?.close();
                                        void studio.visitCompanionHome();
                                    }}
                                >
                                    Go home
                                </button>
                            )}
                        </>
                    )
                    : <p role="status">Home drawing unavailable. Restore it or choose another companion.</p>}
                {temporary && <small role="alert">This choice lasts for this session only.</small>}
                <small>Forgetting leaves the drawing at home.</small>
                <button
                    disabled={busy}
                    onClick={() => {
                        dialog.current?.close();
                        void choice.choose(undefined);
                    }}
                >
                    Forget companion
                </button>
            </dialog>
        </>
    );
}
