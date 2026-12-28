import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { LudoBoard } from './ludo-board.tsx';
import { ludo } from './ludo.ts';

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={ludo} Board={LudoBoard} />;
}
