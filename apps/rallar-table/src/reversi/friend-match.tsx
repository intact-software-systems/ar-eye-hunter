import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { isAction, isPosition } from './is-position.ts';
import { ReversiBoard } from './reversi-board.tsx';
import { colours, reversi } from './reversi.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={reversi}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={ReversiBoard}
        />
    );
}
