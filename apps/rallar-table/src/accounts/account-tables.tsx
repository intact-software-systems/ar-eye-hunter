import { useState } from 'react';

import { FriendsPanel } from '@shared-react/friends-panel.tsx';
import { PartyPanel } from '@shared-react/party-panel.tsx';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';

import { tableRollout } from '../game-night/table-rollout.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';

interface AccountTablesProps {
    readonly count: number;
    readonly friends?: boolean;
    readonly link: string;
    readonly editLink: (value: string) => void;
    readonly enter: (request: FormData | TableRoom['game'], count?: number) => void;
    readonly game?: TableRoom['game'];
}

/** What a signed-in player can open: a table, or a party with friends. */
export function AccountTables({ friends, ...table }: AccountTablesProps) {
    if (friends) {
        return tableRollout.parties && <AccountParty />;
    }
    return <ChooseTable {...table} />;
}

function AccountParty() {
    const [party] = useState(() => RallarParty.createBrowser(rallar, { scope }));
    const [entry] = useState(() => RallarRoomEntry.createBrowser(rallar, { scope }));
    const [friends] = useState(() => RallarFriends.createBrowser(rallar, entry, { scope }));
    return (
        <>
            <FriendsPanel owner={friends} enabled={true} roomRef={null} scope={scope} />
            <PartyPanel owner={party} friends={friends} />
        </>
    );
}

function ChooseTable({ link, editLink, enter, game, count }: Omit<AccountTablesProps, 'friends'>) {
    return (
        <>
            {game && (
                <>
                    <button onClick={() => enter(game, count)}>Create table</button>
                    <h2>Or join a table</h2>
                </>
            )}
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    enter(new FormData(event.currentTarget));
                }}
            >
                <label>
                    Table link<input
                        type="url"
                        name="link"
                        value={link}
                        onChange={(event) => editLink(event.currentTarget.value)}
                        required
                    />
                </label>
                <label>
                    Join code<input name="code" autoComplete="off" required />
                </label>
                <button>Join table</button>
            </form>
        </>
    );
}
