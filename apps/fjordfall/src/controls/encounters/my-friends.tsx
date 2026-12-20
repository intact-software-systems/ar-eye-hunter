import { Waves } from 'lucide-react';
import { useState } from 'react';
import { nestPicture } from '../../scene/companion-house.ts';
import { harmless } from '../../scene/neighbour-toy.ts';
import { cabin } from '../../world/house-decorations.ts';

import { chooseCorner } from '../../play/favourite-corner.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { savedWorldName } from '../../terrain/favourites/world-favourites.ts';
import { LandscapePreview } from '../../terrain/landscape-preview.tsx';
import { haveMet, waterGarden, type CompanionBond } from '../../world/companion-choice.ts';
import { companionId } from '../../world/bonds/introductions.ts';
import { postHomes, type usePlayCompanion } from '../session/use-play-companion.ts';
import { pairDance, sharedGreeting, type Visit } from './use-introductions.ts';

interface FriendListProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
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

interface IntroductionProps {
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
                                offer
                                    ? (
                                        <>
                                            <small>Fly your friend to a clear spot nearby?</small>
                                            <button onClick={() => ask(false)}>No thanks</button>
                                            <button
                                                disabled={state.busy || state.waiting}
                                                onClick={() => update(!meet('Ride'))}
                                            >
                                                Fly together
                                            </button>
                                        </>
                                    )
                                    : (
                                        <button
                                            disabled={state.busy || state.waiting}
                                            onClick={() => ask(true)}
                                        >
                                            {state.bond.movement === 'Fly' ? 'Offer a ride' : 'Borrow wings for a ride'}
                                        </button>
                                    )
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

function FavouriteGame({ state }: Pick<FriendListProps, 'state'>) {
    const { studio, bond, busy, world } = state;
    const { game, ...without } = bond;
    const [declined, decline] = useState(false);
    if (!game || game.world !== world.id) {
        return null;
    }
    const toys = world.objects.filter((item) =>
        item.id !== state.visitor && !(world.id === bond.world && item.id === bond.object) &&
        !state.friends.some((peer) => peer.world === world.id && item.id === peer.object) && harmless(item)
    );
    const { spot, byToy, ...rest } = game;
    const peer = state.friends.find((entry) => entry.world === world.id && entry.object === game.peer);
    function meetHere() {
        const at = state.solo.current?.walkingView();
        if (at) {
            void studio.companion.choose({ ...bond, game: { ...rest, spot: { x: at.x, z: at.z } } });
        }
    }
    const toy = toys.find((item) => item.id === game.toy);
    const portrait = peer && !declined && !bond.house?.mural && world.objects.find((item) => item.id === peer.object);
    return (
        <>
            <span>Favourite game · {game.kind} {toy?.name ?? 'the star'}</span>
            {portrait && (
                <>
                    <span>Gift from {portrait.name} for your companion’s home</span>
                    <Thumbnail fit item={portrait} />
                    <button
                        disabled={busy}
                        onClick={() =>
                            void studio.companion.choose({
                                ...bond,
                                house: { ...(bond.house ?? cabin), mural: nestPicture(portrait) }
                            })}
                    >
                        Hang portrait
                    </button>
                    <button onClick={() => decline(true)}>Maybe later</button>
                </>
            )}
            {toys.length > 0 && (
                <select
                    aria-label="Favourite toy"
                    value={toy?.id ?? ''}
                    disabled={busy}
                    onChange={(event) =>
                        void studio.companion.choose({
                            ...bond,
                            game: { ...rest, ...spot ? { spot } : {}, toy: event.target.value || null }
                        })}
                >
                    <option value="">Star</option>
                    {toys.map((item) => (
                        <option key={item.id} value={item.id}>{item.name} · {world.objects.indexOf(item) + 1}</option>
                    ))}
                </select>
            )}
            {peer && !peer.outing && (
                <button disabled={busy || !state.onFoot} onClick={meetHere}>
                    {spot ? 'Move meeting' : 'Meet here'}
                </button>
            )}
            {toy && peer && !peer.outing && (
                <button
                    aria-pressed={!!byToy}
                    disabled={busy}
                    onClick={() => void studio.companion.choose({ ...bond, game: { ...rest, byToy: true } })}
                >
                    Meet by {toy.name}
                </button>
            )}
            {(spot || byToy) && (
                <button
                    disabled={busy}
                    onClick={() => void studio.companion.choose({ ...bond, game: rest })}
                >
                    Forget meeting
                </button>
            )}
            <button disabled={busy} onClick={() => void studio.companion.choose(without)}>Forget game</button>
        </>
    );
}

function revealRouteChoice(element: HTMLElement | null) {
    element?.scrollIntoView({ block: 'nearest' });
}

function PostRoute({ state }: Pick<FriendListProps, 'state'>) {
    const [open, setOpen] = useState(false);
    const { world, friends, busy, bond, studio } = state;
    const homes = postHomes(world, friends);
    function deliver(post: string) {
        void studio.companion.choose({ ...bond, travelling: false, outing: { post, paused: false } });
    }
    return (
        <>
            <button aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>Post route</button>
            {open && (homes.length
                ? (
                    <>
                        <small>Carry parcels from home to a friend's porch. Leave a clear path.</small>
                        {homes.map((item, index) => (
                            <button
                                key={item.id}
                                ref={index === 0 ? revealRouteChoice : undefined}
                                style={{ scrollMarginBlock: 8 }}
                                disabled={busy}
                                onClick={() => deliver(item.id)}
                            >
                                <Thumbnail fit item={item} />Deliver to {item.name}
                            </button>
                        ))}
                    </>
                )
                : <small ref={revealRouteChoice}>Give another friend a house in this world first.</small>)}
        </>
    );
}

function routeStatus(state: FriendListProps['state'], post: string) {
    const target = postHomes(state.world, state.friends).find((item) => item.id === post);
    if (!target) {
        return 'Waiting for the house to return.';
    }
    return state.bond.travelling ? 'Send this friend home to deliver to ' + target.name : 'Post to ' + target.name;
}

function walkStatus({ outing, travelling }: CompanionBond) {
    if (outing?.paused) {
        return 'Walks are paused.';
    }
    return travelling ? 'Walks start when you send this friend home.' : 'Favourite place · Friends greet here';
}

function Walks({ state }: Pick<FriendListProps, 'state'>) {
    const groundHint = 'Stand on the ground where you want to play.';
    const { studio, busy, bond, solo, onFoot } = state;
    const { outing, ...without } = bond;
    const post = outing && 'post' in outing ? outing.post : undefined;
    const [message, report] = useState('');
    const movement = bond.movement ?? 'Ground';
    function suggest() {
        const corner = state.drawing && chooseCorner(state.world, state.drawing, movement);
        if (!corner) {
            report(movement === 'Swim' ? 'No water nearby.' : 'No clear space nearby.');
            return;
        }
        report('');
        void studio.companion.choose({ ...bond, travelling: false, outing: { ...corner, paused: false } });
    }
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
                        <button disabled={busy || !onFoot} onClick={suggest}>
                            {movement === 'Swim' ? 'Find water' : movement === 'Fly' ? 'Find a perch' : 'Rest nearby'}
                        </button>
                        <PostRoute state={state} />
                    </>
                )
                : (
                    <>
                        <small>{post ? routeStatus(state, post) : walkStatus(bond)}</small>
                        <button
                            disabled={busy}
                            onClick={() =>
                                void studio.companion.choose({
                                    ...bond,
                                    outing: { ...outing, paused: !outing.paused }
                                })}
                        >
                            {outing.paused ? 'Resume' : 'Pause'} {post ? 'deliveries' : 'walks'}
                        </button>
                        {!post && <button disabled={busy || !onFoot} onClick={playHere}>Move here</button>}
                        <button disabled={busy} onClick={() => void studio.companion.choose(without)}>
                            {post ? 'End route' : 'Forget place'}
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

function DanceLesson({ state, friend }: Pick<IntroductionProps, 'state' | 'friend'>) {
    const { bond, studio, busy } = state;
    const tricks = bond.tricks ?? [];
    const move = pairDance(bond, friend).moves[0];
    const name = 'Friend\'s ' + move;
    if (tricks.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
        return <small>Learned a step</small>;
    }
    if (tricks.length === 3) {
        return <small>Trick book full</small>;
    }
    return (
        <>
            <small>From my friend · {move}</small>
            <button
                disabled={busy}
                onClick={() => void studio.companion.choose({ ...bond, tricks: [...tricks, { name, moves: [move] }] })}
            >
                Learn a step
            </button>
        </>
    );
}
