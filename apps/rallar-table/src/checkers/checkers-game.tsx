import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { CheckersBoard } from './checkers-board.tsx';
import { CheckersHelp } from './checkers-help.tsx';
import { checkers, colours } from './checkers.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function CheckersGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={CheckersBoard}
            Help={CheckersHelp}
            rules={checkers}
            colours={colours}
            createWorker={createWorker}
        />
    );
}
