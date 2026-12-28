import { OnlineMatch, type FriendMatchProps } from '../online/online-match.tsx';
import { isAction, isPosition } from './is-position.ts';
import { XiangqiBoard } from './xiangqi-board.tsx';
import { colours, xiangqi } from './xiangqi.ts';

export function FriendMatch(props: FriendMatchProps) {
    return (
        <OnlineMatch
            {...props}
            rules={xiangqi}
            isAction={isAction}
            isPosition={isPosition}
            colours={colours}
            Board={XiangqiBoard}
        />
    );
}
