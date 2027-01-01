import { InvitationPreview, privateHostingNotice } from '@shared-react/temporary-game/game-invitations.tsx';

import { catalogue, playerCounts } from '../catalogue.ts';
import { PlayerCount } from '../party/player-count.tsx';
import type { readPrivateTableLink } from '../read-invitation.ts';
import type { TableRoom } from '../table-room.ts';
import type { useLobby } from '../use-lobby.ts';
import { privateTableName, type FriendAuthority } from './private-table-rules.ts';

interface PrivateEntryProps {
    readonly authority: FriendAuthority;
    readonly friends?: boolean;
    readonly game?: TableRoom['game'];
    readonly choose: (game: TableRoom['game']) => void;
    readonly count: number;
    readonly setCount: (count: number) => void;
    readonly link: string;
    readonly editLink: (link: string) => void;
    readonly lobby: ReturnType<typeof useLobby>;
    readonly privateLink: ReturnType<typeof readPrivateTableLink>;
}

export function PrivateEntry(
    { authority, friends, game, choose, count, setCount, link, editLink, lobby, privateLink }: PrivateEntryProps
) {
    const { user, enterPrivate } = lobby;
    function chooseGame(id: string) {
        const next = catalogue.find((item) => item.id === id);
        if (next) {
            choose(next);
            setCount(2);
        }
    }
    return (
        <>
            {friends && (
                <label>
                    Private game
                    <select value={game?.id} onChange={(event) => chooseGame(event.target.value)}>
                        {catalogue.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>
            )}
            {game && !link && (
                <>
                    <PlayerCount counts={playerCounts(game)} count={count} select={setCount} />
                    <button
                        className="primary"
                        onClick={() =>
                            enterPrivate({
                                kind: 'host',
                                capacity: count,
                                displayName: privateTableName(game, authority)
                            })}
                    >
                        Host private table
                    </button>
                    <p>{privateHostingNotice}</p>
                </>
            )}
            {!game && !user && !privateLink && (
                <label>
                    Private invitation<input
                        type="url"
                        autoComplete="off"
                        value={link}
                        onChange={(event) => editLink(event.target.value.trim())}
                    />
                </label>
            )}
            {privateLink && (
                <>
                    <InvitationPreview invitation={privateLink} />
                    <button className="primary" onClick={() => enterPrivate(privateLink)}>
                        Join private table
                    </button>
                </>
            )}
        </>
    );
}
