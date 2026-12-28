import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { isAction, isPosition } from './is-position.ts';
import { MorrisBoard } from './morris-board.tsx';
import { colours, morris } from './morris.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={morris}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={MorrisBoard}
        />
    );
}
