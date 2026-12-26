import { useState } from 'react';

import type { CompanionTrick, TrickMove } from '../../world/companion-choice.ts';
import type { Playback } from './companion-tricks.tsx';
import { moves } from './teach-trick.tsx';

interface Round extends Playback {
    readonly trick: CompanionTrick;
    readonly reduced: boolean;
    readonly again: () => void;
}

export function CopyGame({ trick, cue, playMoves, reduced, again }: Round) {
    const [matched, match] = useState(0);
    const [missed, miss] = useState(false);
    const complete = matched === trick.moves.length;
    const turn = missed ? 'Try that move again' : 'Your turn · Copy me';
    function repeat() {
        if (complete) {
            again();
        }
        match(0);
        miss(false);
        playMoves(trick.moves);
    }
    function tryMove(move: TrickMove) {
        if (move !== trick.moves[matched]) {
            miss(true);
            return;
        }
        miss(false);
        match(matched + 1);
        if (!reduced && matched + 1 === trick.moves.length) {
            playMoves(['Hop', 'Wiggle']);
        }
    }
    if (complete) {
        return (
            <>
                <strong role="status">Perfect match! ★ {trick.name}</strong>
                <p>{trick.moves.join(' · ')}</p>
                <button className="primary" onClick={repeat}>Play again</button>
            </>
        );
    }
    return (
        <>
            <strong role="status">
                {cue ? 'Watch me · ' + cue : turn}
            </strong>
            <p>{trick.moves.map((move, index) => index < matched ? move : '○').join(' · ')}</p>
            <div className="trick-row">
                {moves.map((move) => <button key={move} disabled={!!cue} onClick={() => tryMove(move)}>{move}</button>)}
            </div>
            <button disabled={!!cue} onClick={repeat}>Watch again</button>
        </>
    );
}
