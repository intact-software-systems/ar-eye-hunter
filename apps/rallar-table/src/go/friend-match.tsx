import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { GoBoard } from './go-board.tsx';
import { go } from './go.ts';

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={go} Board={GoBoard} />;
}
