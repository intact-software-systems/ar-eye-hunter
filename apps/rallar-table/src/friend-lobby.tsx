import { useState } from 'react';

import { FriendsPanel } from '@shared-react/friends-panel.tsx';
import { PartyPanel } from '@shared-react/party-panel.tsx';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarScheduledSessions } from '@shared-web/browser/rooms/sessions/rallar-scheduled-sessions.ts';

import { playerCounts } from './catalogue.ts';
import { tableRollout } from './game-night/table-rollout.ts';
import { OpponentsPanel } from './opponents/opponents-panel.tsx';
import { GroupTable, type EndedTable } from './party/group-table.tsx';
import { PlayerCount } from './party/player-count.tsx';
import { readInvitation } from './read-invitation.ts';
import { TableInvitation } from './table-invitation.tsx';
import { scope } from './table-participants.ts';
import type { TableRoom } from './table-room.ts';
import { useLobby } from './use-lobby.ts';

interface LobbyProps {
    readonly friends?: boolean;
    readonly game?: TableRoom['game'];
    readonly link: string;
    readonly leave: () => void;
}

export function FriendLobby(props: LobbyProps) {
    const [ended, setEnded] = useState<EndedTable>();
    if (!ended) {
        return <ActiveLobby {...props} onEnd={setEnded} />;
    }
    return (
        <main className="page lobby">
            <button className="link back" onClick={props.leave}>← Game library</button>
            <h1>{ended.title}</h1>
            <p role="status">{ended.status}</p>
        </main>
    );
}

function ActiveLobby(props: LobbyProps & { readonly onEnd: (ended: EndedTable) => void; }) {
    const { user, busy, error, table, enter, login, signOut, clearError } = useLobby();
    const [ready, setReady] = useState(false);
    const [editedLink, setEditedLink] = useState<string>();
    const link = editedLink ?? props.link;
    const invitation = link ? readInvitation(link) : undefined;
    const selected = table?.game ?? invitation?.game ?? props.game;
    if (table && (ready || table.resuming)) {
        return <GroupTable table={table} leave={props.leave} onEnd={props.onEnd} />;
    }
    return (
        <main className="page lobby">
            <button className="link back" onClick={props.leave}>← Game library</button>
            <h1>{props.game && !table ? `Play ${props.game.name} with a friend` : 'Play a friend'}</h1>
            {!table && invitation && <p role="status">Invitation to {invitation.game.name}</p>}
            {!table && !error && link && !invitation && (
                <p role="alert">Invalid invitation. Paste the original table link.</p>
            )}
            <p>
                {selected && 'counts' in selected
                    ? 'Rallar verifies every seat. The game server deals each player a separate view. Leaving ends the table.'
                    : (
                        <>
                            Play with someone you trust. The host can cheat by modifying the game in their browser. The
                            match ends if the host closes the tab.
                        </>
                    )}
            </p>
            {error && <p role="alert">{error}</p>}
            <fieldset disabled={busy}>
                {!user && <Account login={login} />}
                {user && (
                    <div className="account">
                        Signed in as {user}
                        {!table && <button className="link" onClick={signOut}>Sign out</button>}
                    </div>
                )}
                {user && table && <Waiting table={table} ready={() => setReady(true)} />}
                {user && !table && !props.friends && (
                    <ChooseTable
                        game={props.game}
                        link={editedLink ?? (invitation ? props.link : '')}
                        editLink={(value) => {
                            clearError();
                            setEditedLink(value);
                        }}
                        enter={enter}
                    />
                )}
                {user && !table && props.friends && tableRollout.parties && <AccountParty key={user} />}
            </fieldset>
            {user && !table && props.friends && <OpponentsPanel key={user} enter={enter} busy={busy} />}
        </main>
    );
}

function AccountParty() {
    const [party] = useState(() => RallarParty.createBrowser(rallar, { scope }));
    const [entry] = useState(() => RallarRoomEntry.createBrowser(rallar, { scope }));
    const [friends] = useState(() => RallarFriends.createBrowser(rallar, entry, { scope }));
    const [sessions] = useState(() => RallarScheduledSessions.createBrowser(rallar, entry, { scope }));
    return (
        <>
            <FriendsPanel owner={friends} sessions={sessions} enabled={true} roomRef={null} scope={scope} />
            <PartyPanel owner={party} friends={friends} />
        </>
    );
}

function Account({ login }: { readonly login: (form: FormData, register: boolean) => void; }) {
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                login(
                    new FormData(event.currentTarget),
                    (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'register'
                );
            }}
        >
            <label>
                Username<input name="username" autoComplete="username" required />
            </label>
            <label>
                Password<input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button className="primary">Sign in</button>
            <button value="register">Create account</button>
        </form>
    );
}

function ChooseTable(
    { link, editLink, enter, game }: {
        readonly link: string;
        readonly editLink: (value: string) => void;
        readonly enter: (request: FormData | TableRoom['game'], count?: number) => void;
        readonly game?: TableRoom['game'];
    }
) {
    const [count, setCount] = useState(2);
    return (
        <>
            {game && (
                <>
                    <PlayerCount counts={playerCounts(game)} count={count} select={setCount} />
                    <button className="primary" onClick={() => enter(game, count)}>Create table</button>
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

function Waiting({ table, ready }: { readonly table: TableRoom; readonly ready: () => void; }) {
    const Help = table.game.help;
    return (
        <>
            <h2>{table.game.name}</h2>
            <Help />
            {table.invitation && (
                <TableInvitation count={table.count} key={table.invitation.link} invitation={table.invitation} />
            )}
            <button className="primary" onClick={ready}>Ready</button>
        </>
    );
}
