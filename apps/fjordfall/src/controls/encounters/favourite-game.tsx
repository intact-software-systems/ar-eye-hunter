import { useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { nestPicture } from '../../scene/companions/homes/companion-house.ts';
import { harmless } from '../../scene/companions/neighbour-toy.ts';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { cabin } from '../../world/house-decorations.ts';
import type { FriendListProps, IntroductionProps } from './my-friends.tsx';
import { pairDance } from './use-greeting.ts';

export function FavouriteGame({ state }: Pick<FriendListProps, 'state'>) {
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
    const toy = toys.find((item) => item.id === game.toy);
    const portrait = peer && !declined && !bond.house?.mural && world.objects.find((item) => item.id === peer.object);
    return (
        <>
            <span>Favourite game · {game.kind} {toy?.name ?? 'the star'}</span>
            {portrait && <PortraitGift state={state} portrait={portrait} decline={() => decline(true)} />}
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
            <MeetingPlace state={state} game={game} canMeet={!!peer && !peer.outing} toy={toy} />
            <button disabled={busy} onClick={() => void studio.companion.choose(without)}>Forget game</button>
        </>
    );
}

interface PortraitProps extends Pick<FriendListProps, 'state'> {
    readonly portrait: WorldObject;
    readonly decline: () => void;
}

function PortraitGift({ state, portrait, decline }: PortraitProps) {
    const { studio, bond, busy } = state;
    return (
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
            <button onClick={decline}>Maybe later</button>
        </>
    );
}

interface PlaceProps extends Pick<FriendListProps, 'state'> {
    readonly toy: WorldObject | undefined;
    readonly canMeet: boolean;
    readonly game: NonNullable<CompanionBond['game']>;
}

function MeetingPlace({ state, game, canMeet, toy }: PlaceProps) {
    const { studio, bond, busy } = state;
    const { spot, byToy, ...rest } = game;
    function meetHere() {
        const at = state.solo.current?.walkingView();
        if (at) {
            void studio.companion.choose({ ...bond, game: { ...rest, spot: { x: at.x, z: at.z } } });
        }
    }
    return (
        <>
            {canMeet && (
                <button disabled={busy || !state.onFoot} onClick={meetHere}>
                    {spot ? 'Move meeting' : 'Meet here'}
                </button>
            )}
            {toy && canMeet && (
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
        </>
    );
}

export function DanceLesson({ state, friend }: Pick<IntroductionProps, 'state' | 'friend'>) {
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
