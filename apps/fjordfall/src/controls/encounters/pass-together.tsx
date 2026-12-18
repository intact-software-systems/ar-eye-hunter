import type { ReactNode } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import './pass-together.css';

export type Recipient = 'visitor' | 'resident';

interface Props {
    readonly visitor: WorldObject;
    readonly resident: WorldObject;
    readonly holder?: Recipient;
    readonly hide: boolean;
    readonly switchGame: () => void;
    readonly hidingPlace: Recipient;
    readonly toy: ReactNode;
    readonly busy: boolean;
    readonly pass: (recipient: Recipient) => void;
    readonly stop: () => void;
    readonly home: () => void;
    readonly build: () => void;
}

export function PassTogether(props: Props) {
    const { holder, toy, hide, hidingPlace, busy, pass, stop, home, build } = props;
    function player(side: Recipient) {
        return (
            <button
                aria-label={(hide ? 'Look by ' : 'Pass to ') + side}
                disabled={!!holder}
                className={holder && side === (hide ? hidingPlace : holder) ? 'primary' : undefined}
                onClick={() => pass(side)}
            >
                <Thumbnail item={props[side]} fit />
                {hide ? holder && side === hidingPlace ? toy : 'Look' : side === holder ? 'Got it!' : 'Pass'}
            </button>
        );
    }
    return (
        <div className="shared-greeting pass-together" role="group" aria-label="Play together">
            <div className="pass-players">
                {player('visitor')}
                <div role="status">
                    {!hide && <span aria-hidden data-holder={holder}>{toy}</span>}
                    {hide
                        ? holder ? holder === hidingPlace ? 'Found it!' : 'Over here!' : 'Who has it?'
                        : holder
                        ? props[holder].name + ' passes back'
                        : 'Your turn'}
                </div>
                {player('resident')}
            </div>
            <div className="pass-actions">
                <button onClick={stop}>Stop</button>
                <button disabled={!!holder} onClick={props.switchGame}>{hide ? 'Pass' : 'Hide the toy'}</button>
                <button disabled={busy} onClick={home}>Call home</button>
                <button onClick={build}>Stop and build</button>
            </div>
        </div>
    );
}
