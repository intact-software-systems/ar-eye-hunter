import {
    House,
    PawPrint,
    Sparkles,
    WandSparkles
} from 'lucide-react';
import { useMemo } from 'react';

import { adventureMovement } from '../../play/companions/travelling-companion.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { growthStage, type CompanionBond } from '../../world/companion-choice.ts';
import { MovementPicker } from '../../world/launch/movement-picker.tsx';
import { portalLabel } from '../../world/studio-view.ts';
import { HomeBuilder } from '../companions/home-builder.tsx';
import { HomeWelcome, homeWelcome } from '../companions/home-welcome.tsx';
import { CompanionTricks } from '../tricks/companion-tricks.tsx';
import { CompanionFriend } from './companion-friend.tsx';
import type { ProfileProps } from './companion-menu.tsx';
import { MyFriends } from './my-friends.tsx';
import type { CareTool } from './use-care-navigation.ts';
import type { Visit } from './use-introductions.ts';

export const conflictMessage =
    'Friends changed in another tab. This change was not saved. Reload to see your saved friends.';

interface CarePanelProps extends ProfileProps {
    readonly introduce: (friend: CompanionBond, activity?: Visit) => boolean;
    readonly panel: CareTool | undefined;
    readonly back: () => void;
}

export function CarePanel({ state, panel, back, close, open, introduce }: CarePanelProps) {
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
