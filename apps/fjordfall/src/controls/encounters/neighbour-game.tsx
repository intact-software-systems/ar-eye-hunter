import { useEffect, useState } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { PassTogether, type Recipient } from './pass-together.tsx';
import './neighbour-game.css';

export interface NeighbourPlay {
    readonly guest: CompanionBond;
    readonly resident: CompanionBond;
    readonly visitor: string;
    readonly shy: boolean;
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
    const [turn, pass] = useState<'watching' | 'player' | Recipient>('watching');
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
                holder={turn === 'player' ? undefined : turn}
                toy={token}
                busy={state.busy}
                pass={pass}
                stop={stop}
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
        <div role="status" className="shared-greeting neighbour-game">
            {drawing && <Thumbnail fit item={drawing} />}
            <span>
                <span aria-hidden="true" className={shy ? 'pair-toy' : 'pair-toy passing'}>
                    {token}
                </span>
                {shy ? 'I’ll watch' : toy ? 'Pass ' + toy.name + '?' : 'Pass the star?'}
            </span>
            {resident && <Thumbnail fit item={resident} />}
            {!shy && resident && drawing && <button className="primary" onClick={() => pass('player')}>Join in</button>}
        </div>
    );
}
