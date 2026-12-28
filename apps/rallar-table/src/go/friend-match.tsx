import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { GoBoard } from './go-board.tsx';
import { definitionFor } from './go.ts';

export function FriendMatch(props: FriendMatchProps) {
    const game = props.table.game;
    const position = props.connection.state?.match?.position;
    if (
        !('size' in game) ||
        (position &&
            (!('board' in position) || !Array.isArray(position.board) || position.board.length !== game.size ** 2))
    ) {
        return (
            <main className="page lobby">
                <p role="alert">Board size does not match this table.</p>
                <button onClick={props.leave}>Game library</button>
            </main>
        );
    }
    return <PartyMatch {...props} definition={definitionFor(game.id)} Board={GoBoard} />;
}
