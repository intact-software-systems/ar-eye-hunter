import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { haveMet, waterGarden, type CompanionBond } from '../../world/companion-choice.ts';
import { companionId } from '../../world/decode-stored-bond.ts';
import { portalLabel } from '../../world/studio-view.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { sharedGreeting } from './use-introductions.ts';

interface FriendListProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
    readonly back: () => void;
    readonly close: () => void;
    readonly introduce: (friend: CompanionBond) => boolean;
}

export function MyFriends(props: FriendListProps) {
    const { state, back, close } = props;
    const { bond, friends, busy, studio } = state;
    return (
        <>
            <div className="row">
                <strong>My friends</strong>
                <button onClick={back}>Back</button>
            </div>
            {[bond, ...friends].map((friend) => <FriendCard key={companionId(friend)} {...props} friend={friend} />)}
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

function FriendCard({ state, friend, back, close, introduce }: FriendListProps & { readonly friend: CompanionBond; }) {
    const { bond, world, worlds, studio, busy } = state;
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
        <section className="companion-profile friend-card">
            {drawing && <Thumbnail fit item={drawing} />}
            <div>
                <strong>{drawing?.name ?? 'Drawing unavailable'}</strong>
                <span>
                    {friend.personality ?? 'Curious'} · {home ? portalLabel(home, worlds) : 'Home unavailable'}
                </span>
                {!current && drawing && !state.adventure && (
                    <Introduction
                        state={state}
                        friend={friend}
                        meet={() => {
                            if (!introduce(friend)) {
                                return false;
                            }
                            close();
                            back();
                            return true;
                        }}
                    />
                )}
                {current
                    ? <span role="status">Current companion</span>
                    : (
                        <button disabled={busy} onClick={select}>
                            {drawing ? 'Come along' : 'Select friend'}
                        </button>
                    )}
                {current && state.here && drawing && !state.adventure && (
                    <>
                        <Walks state={state} />
                        <Garden state={state} />
                    </>
                )}
            </div>
        </section>
    );
}

interface IntroductionProps {
    readonly state: FriendListProps['state'];
    readonly friend: CompanionBond;
    readonly meet: () => boolean;
}

function Introduction({ state, friend, meet }: IntroductionProps) {
    const [away, update] = useState(false);
    const known = haveMet(state.bond, friend);
    const here = friend.world === state.world.id;
    return (
        <>
            {known && <strong>{sharedGreeting(state.bond, friend).label}</strong>}
            {here && state.bond.travelling && (
                <>
                    <button disabled={state.busy || state.waiting || !state.visitor} onClick={() => update(!meet())}>
                        {known ? 'Greet again' : 'Introduce'}
                    </button>
                    {away && <small role="status">Bring both friends close together with a clear view.</small>}
                </>
            )}
        </>
    );
}

function walkStatus({ outing, travelling }: CompanionBond) {
    if (outing?.paused) {
        return 'Walks are paused.';
    }
    return travelling ? 'Walks start when you send this friend home.' : 'Favourite place';
}

function Walks({ state }: Pick<FriendListProps, 'state'>) {
    const groundHint = 'Stand on the ground where you want to play.';
    const { studio, busy, bond, solo, onFoot } = state;
    const { outing, ...without } = bond;
    const [message, report] = useState('');
    function playHere() {
        const point = solo.current?.walkingView();
        if (!point) {
            report(groundHint);
            return;
        }
        report('');
        const { x, z } = point;
        void studio.companion.choose({ ...bond, travelling: false, outing: { x, z, paused: false } });
    }
    return (
        <>
            {!outing
                ? (
                    <>
                        <button disabled={busy || !onFoot} onClick={playHere}>Play here</button>
                        <small>{onFoot ? 'Walk from home to where I stand, play and return.' : groundHint}</small>
                    </>
                )
                : (
                    <>
                        <small>{walkStatus(bond)}</small>
                        <button
                            disabled={busy}
                            onClick={() =>
                                void studio.companion.choose({
                                    ...bond,
                                    outing: { ...outing, paused: !outing.paused }
                                })}
                        >
                            {outing.paused ? 'Resume walks' : 'Pause walks'}
                        </button>
                        <button disabled={busy} onClick={() => void studio.companion.choose(without)}>
                            Forget place
                        </button>
                    </>
                )}
            {message && <span role="status">{message}</span>}
        </>
    );
}

function Garden({ state }: Pick<FriendListProps, 'state'>) {
    const { bond, busy, studio } = state;
    const { garden, ...without } = bond;
    return (
        <>
            {garden && <strong>{garden}</strong>}
            {garden !== 'Bloom' && (
                <button
                    disabled={busy}
                    onClick={() => void studio.companion.choose(waterGarden(bond))}
                >
                    {garden ? 'Water' : 'Plant a seed'}
                </button>
            )}
            {garden && (
                <button disabled={busy} onClick={() => void studio.companion.choose(without)}>Remove plant</button>
            )}
        </>
    );
}
