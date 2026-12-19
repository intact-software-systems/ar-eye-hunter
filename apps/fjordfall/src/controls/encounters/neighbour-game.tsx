import { useEffect, useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { DrawTogether } from './draw-together.tsx';
import { PassTogether, type Recipient } from './pass-together.tsx';
import './neighbour-game.css';

export interface NeighbourPlay {
    readonly exchange?: string;
    readonly origin?: GroundPoint;
    readonly guest: CompanionBond;
    readonly resident: CompanionBond;
    readonly visitor: string;
    readonly shy: boolean;
    readonly favourite?: CompanionBond['game'];
    readonly toy?: WorldObject;
}

interface NeighbourGameProps {
    readonly state: Extract<NonNullable<ReturnType<typeof usePlayCompanion>>, { bond: CompanionBond; }>;
    readonly game: NeighbourPlay;
    readonly stop: () => void;
}

export function NeighbourGame({ state, game, stop }: NeighbourGameProps) {
    const { shy, toy } = game;
    const { drawing, studio, bond } = state;
    const [hide, change] = useState(game.favourite?.kind === 'Hide');
    const [rounds, count] = useState(0);
    const [visiting, changeHands] = useState(true);
    const [turn, pass] = useState<'watching' | 'player' | Recipient>('watching');
    useEffect(() => {
        if (turn === 'watching' && !shy && !game.exchange) {
            const timer = window.setInterval(() => changeHands((previous) => !previous), 1300);
            return () => window.clearInterval(timer);
        }
    }, [turn, shy, game.exchange]);
    const resident = state.world.objects.find((item) => item.id === game.resident.object);
    useEffect(() => {
        if (turn === 'player') {
            return;
        }
        const timer = turn === 'watching'
            ? window.setTimeout(stop, shy ? 5000 : 12000)
            : window.setTimeout(() => pass('player'), 1200);
        return () => window.clearTimeout(timer);
    }, [stop, shy, turn]);
    const token = toy ? <Thumbnail fit item={toy} /> : '★';
    if (turn !== 'watching' && resident && drawing) {
        return (
            <PassTogether
                visitor={drawing}
                resident={resident}
                hide={hide}
                switchGame={() => {
                    change(!hide);
                    count(0);
                }}
                hidingPlace={rounds % 3 === 1 ? 'resident' : 'visitor'}
                holder={turn === 'player' ? undefined : turn}
                toy={token}
                busy={state.busy}
                pass={(side) => {
                    count(rounds + 1);
                    pass(side);
                }}
                stop={() => {
                    stop();
                    if (rounds >= 2 && !state.busy) {
                        const previous = state.world.objects.find((item) => item.id === game.favourite?.toy);
                        // A saved game without a spot means the maker has already forgotten it.
                        const place = game.favourite
                            ? game.favourite.spot
                            : !game.resident.outing
                            ? state.solo.current?.walkingView()
                            : undefined;
                        void studio.companion.choose({
                            ...bond,
                            game: {
                                world: state.world.id,
                                peer: resident.id,
                                ...(place ? { spot: { x: place.x, z: place.z } } : {}),
                                toy: toy?.id ?? previous?.id ?? null,
                                kind: hide ? 'Hide' : 'Pass'
                            }
                        });
                    }
                }}
                home={() => {
                    stop();
                    void studio.companion.choose({ ...bond, travelling: false });
                }}
                build={() => {
                    stop();
                    studio.mode('Build');
                }}
            />
        );
    }
    return (
        <div role="status" className="shared-greeting neighbour-game" data-exchange={!!game.exchange}>
            {!game.exchange && drawing && <Thumbnail fit item={drawing} />}
            <span>
                {game.exchange
                    ? (
                        <svg viewBox="0 0 48 48" role="img" aria-label="Stage idea">
                            <path fill="#f58b73" d="M4 5h40v31h-7l3-12Q31 18 30 10H18q-1 8-10 14l3 12H4Z" />
                            <path fill="#ffda77" d="m24 14 3 6 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z" />
                            <rect fill="#ffd795" x="3" y="36" width="42" height="5" rx="2" />
                        </svg>
                    )
                    : shy
                    ? <span aria-hidden="true" className="pair-toy">{token}</span>
                    : (
                        <span
                            className="pair-toy"
                            role="img"
                            data-visitor={visiting}
                            aria-label={visiting ? 'Visitor has the toy' : 'Resident has the toy'}
                        >
                            {token}
                        </span>
                    )}
                {game.exchange
                    ? 'A stage for the show?'
                    : shy
                    ? 'I’ll watch'
                    : (hide ? 'Hide ' : 'Pass ') + (toy?.name ?? 'the star') + '?'}
            </span>
            {game.exchange
                ? (
                    <>
                        <DrawTogether close={stop} />
                        <button onClick={stop}>No thanks</button>
                    </>
                )
                : resident && <Thumbnail fit item={resident} />}
            {!shy && resident && drawing && <button onClick={() => pass('player')}>Join in</button>}
        </div>
    );
}
