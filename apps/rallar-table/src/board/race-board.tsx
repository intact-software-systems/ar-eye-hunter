import type { PublicPositions } from '../game-night/round.ts';
import { StigespillBoard } from '../stigespill/stigespill-board.tsx';
import { SugorokuBoard } from '../sugoroku/sugoroku-board.tsx';
import type { BoardProps, Match } from '../table-match.ts';

type RacePosition = PublicPositions['sugoroku' | 'stigespill' | 'stigespill-tactical'];

interface RaceBoardProps extends Omit<BoardProps<RacePosition, string | number>, 'position'> {
    readonly match: Match<RacePosition>;
    readonly watching: boolean;
}

export function RaceBoard({ match, watching, ...controls }: RaceBoardProps) {
    const { history, position } = match;
    const lastMove = history.at(position.choosing ? -2 : -1);
    return (
        <div style={{ width: '100%', display: 'grid', justifyItems: 'center' }}>
            {position.result && <p>{position.result.reason}</p>}
            {watching && lastMove && <span>{lastMove}</span>}
            {'stops' in position
                ? <SugorokuBoard {...controls} position={position} />
                : <StigespillBoard {...controls} position={position} />}
        </div>
    );
}
