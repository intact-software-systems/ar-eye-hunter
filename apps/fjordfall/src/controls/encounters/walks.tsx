import { useState } from 'react';

import { chooseCorner } from '../../play/companions/favourite-corner.ts';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { waterGarden, type CompanionBond } from '../../world/companion-choice.ts';
import { postHomes } from '../companions/use-routines.ts';
import type { FriendListProps } from './my-friends.tsx';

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

export function Walks({ state }: Pick<FriendListProps, 'state'>) {
    const groundHint = 'Stand on the ground where you want to play.';
    const { studio, busy, bond, solo, onFoot } = state;
    const { outing } = bond;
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
                : <RouteControls state={state} playHere={playHere} />}
            {message && <span role="status">{message}</span>}
        </>
    );
}

function RouteControls({ state, playHere }: Pick<FriendListProps, 'state'> & { readonly playHere: () => void; }) {
    const { studio, busy, bond, onFoot } = state;
    const { outing, ...without } = bond;
    if (!outing) {
        return null;
    }
    const post = 'post' in outing ? outing.post : undefined;
    return (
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
    );
}

export function Garden({ state }: Pick<FriendListProps, 'state'>) {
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
