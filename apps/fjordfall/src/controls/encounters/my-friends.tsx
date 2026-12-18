import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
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
