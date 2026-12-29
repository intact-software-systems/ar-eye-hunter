import { Waves } from 'lucide-react';
import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { savedWorldName } from '../../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../../terrain/landscape-preview.tsx';
import { companionId } from '../../world/bonds/introductions.ts';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
import type { ActiveCompanion } from '../companions/use-play-companion.ts';
import { DanceLesson, FavouriteGame } from './favourite-game.tsx';
import { sharedGreeting } from './use-greeting.ts';
import type { Visit } from './use-introductions.ts';
import { Garden, Walks } from './walks.tsx';

export interface FriendListProps {
    readonly state: ActiveCompanion;
    readonly back: () => void;
    readonly close: () => void;
    readonly introduce: (friend: CompanionBond, activity?: Visit) => boolean;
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
                    <small>Draw, then choose Make 3D → Play in world → Make a friend.</small>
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
    const homeName = home ? savedWorldName(worlds, home) : 'Home unavailable';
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
                {home && (
                    <b>
                        <span className="friend-landscape" role="img" aria-label={'Home in ' + homeName}>
                            {home.terrain ? <LandscapePreview terrain={home.terrain} /> : <Waves />}
                        </span>
                        {home.id === world.id ? 'Lives here' : current && state.visitor ? 'Visiting' : 'Other world'}
                    </b>
                )}
                <span>
                    {friend.personality ?? 'Curious'} · {homeName}
                </span>
                {!current && drawing && !state.adventure && (
                    <Introduction
                        state={state}
                        friend={friend}
                        meet={(activity) => {
                            if (!introduce(friend, activity)) {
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
                {current && !state.adventure && <FavouriteGame state={state} />}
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

export interface IntroductionProps {
    readonly state: FriendListProps['state'];
    readonly friend: CompanionBond;
    readonly meet: (activity?: Visit) => boolean;
}

function Introduction({ state, friend, meet }: IntroductionProps) {
    const [offer, ask] = useState(false);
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
                    {known && (
                        <>
                            <button
                                disabled={state.busy || state.waiting || !state.visitor}
                                onClick={() => update(!meet('Dance'))}
                            >
                                Dance together
                            </button>
                            <button
                                disabled={state.busy || state.waiting || !state.visitor}
                                onClick={() => update(!meet('Copy'))}
                            >
                                Copy my steps
                            </button>
                            {state.bond.movement !== 'Swim' && (!friend.movement || friend.movement === 'Ground') && (
                                <RideOffer
                                    flying={state.bond.movement === 'Fly'}
                                    disabled={state.busy || state.waiting}
                                    offer={offer}
                                    ask={ask}
                                    ride={() => update(!meet('Ride'))}
                                />
                            )}
                            {friend.house && (
                                <button
                                    disabled={state.busy || state.waiting}
                                    onClick={() => update(!meet('Party'))}
                                >
                                    Porch party
                                </button>
                            )}
                            <DanceLesson state={state} friend={friend} />
                        </>
                    )}
                    {away && (
                        <small role="status">
                            {offer
                                ? 'Try a resting friend with room to land.'
                                : 'Bring both friends close together with a clear view.'}
                        </small>
                    )}
                </>
            )}
        </>
    );
}

interface RideProps {
    readonly flying: boolean;
    readonly disabled: boolean;
    readonly offer: boolean;
    readonly ask: (offer: boolean) => void;
    readonly ride: () => void;
}

function RideOffer({ flying, disabled, offer, ask, ride }: RideProps) {
    return offer
        ? (
            <>
                <small>Fly your friend to a clear spot nearby?</small>
                <button onClick={() => ask(false)}>No thanks</button>
                <button
                    disabled={disabled}
                    onClick={ride}
                >
                    Fly together
                </button>
            </>
        )
        : (
            <button
                disabled={disabled}
                onClick={() => ask(true)}
            >
                {flying ? 'Offer a ride' : 'Borrow wings for a ride'}
            </button>
        );
}
