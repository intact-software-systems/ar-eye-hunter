import { useEffect } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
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
    const resident = state.world.objects.find((item) => item.id === game.resident.object);
    useEffect(() => {
        const timer = window.setTimeout(stop, shy ? 5000 : 12000);
        return () => window.clearTimeout(timer);
    }, [stop, shy]);
    return (
        <div role="status" className="shared-greeting neighbour-game">
            {state.drawing && <Thumbnail fit item={state.drawing} />}
            <span>
                <span aria-hidden="true" className={shy ? 'pair-toy' : 'pair-toy passing'}>
                    {toy ? <Thumbnail fit item={toy} /> : '★'}
                </span>
                {shy ? 'I’ll watch' : toy ? 'Pass ' + toy.name + '?' : 'Pass the star?'}
            </span>
            {resident && <Thumbnail fit item={resident} />}
        </div>
    );
}
