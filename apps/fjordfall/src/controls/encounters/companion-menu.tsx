import { PawPrint } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { adventureMovement } from '../../play/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { growthStage, type CompanionBond } from '../../world/companion-choice.ts';
import { MovementPicker } from '../../world/launch/movement-picker.tsx';
import { portalLabel } from '../../world/studio-view.ts';
import { CompanionTricks } from '../companion-tricks.tsx';
import { HomeBuilder } from '../home-builder.tsx';
import { CompanionFriend } from './companion-friend.tsx';

import './companion-menu.css';

import type { usePlayCompanion } from '../session/use-play-companion.ts';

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
