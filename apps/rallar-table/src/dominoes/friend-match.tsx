import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { DominoesBoard } from './dominoes-board.tsx';
import { dominoes } from './dominoes.ts';

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={dominoes} Board={DominoesBoard} />;
}
