import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { BackgammonBoard } from './backgammon-board.tsx';
import { backgammon, colours } from './backgammon.ts';
import { isAction, isPosition } from './is-position.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={backgammon}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={BackgammonBoard}
        />
    );
}
