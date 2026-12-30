import { useState } from 'react';

import { FriendsPanel } from '@shared-react/friends-panel.tsx';
import { PartyPanel } from '@shared-react/party-panel.tsx';
import { InvitationPreview, privateHostingNotice } from '@shared-react/temporary-game/game-invitations.tsx';
import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { catalogue, playerCounts } from './catalogue.ts';
import { tableRollout } from './game-night/table-rollout.ts';

import { OpponentsPanel } from './opponents/opponents-panel.tsx';
import { GroupTable, type EndedTable } from './party/group-table.tsx';
import { PlayerCount } from './party/player-count.tsx';
import { readInvitation, readPrivateTableLink } from './read-invitation.ts';
import { TableInvitations } from './table-invitation.tsx';
import { privateTableName, scope } from './table-participants.ts';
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
    const { user, busy, error, asksInvitationCode, table, enter, enterPrivate, login, signOut, clearError } =
        useLobby();
    const [ready, setReady] = useState(false);
    const [editedLink, setEditedLink] = useState<string>();
    const link = editedLink ?? props.link;
    const [count, setCount] = useState(2);
    const privateLink = link ? readPrivateTableLink(link) : undefined;
    const invitation = link ? readInvitation(link) : undefined;
    const [choice, choose] = useState(catalogue[0]);
    const game = props.friends ? choice : props.game;
    const selected = table?.game ?? invitation?.game ?? game;
    if (table && (ready || table.resuming)) {
        return <GroupTable table={table} leave={props.leave} onEnd={props.onEnd} />;
    }
    return (
        <main className="page lobby">
            <button className="link back" onClick={props.leave}>← Game library</button>
            <h1>{props.game && !table ? `Play ${props.game.name} with a friend` : 'Play a friend'}</h1>
            {!table && invitation && <p role="status">Invitation to {invitation.game.name}</p>}
            {!table && !error && link && !invitation && !privateLink && (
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
                {!table && !invitation && (
                    <>
                        {props.friends && (
                            <label>
                                Private game
                                <select
                                    value={choice.id}
                                    onChange={(event) => {
                                        const next = catalogue.find((item) => item.id === event.target.value);
                                        if (next) {
                                            choose(next);
                                            setCount(2);
                                        }
                                    }}
                                >
                                    {catalogue.map((item) => (
                                        <option key={item.id} value={item.id}>{item.name}</option>
                                    ))}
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
                                            displayName: privateTableName(game)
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
                                    onChange={(event) => {
                                        clearError();
                                        setEditedLink(event.target.value.trim());
                                    }}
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
                )}
                {!user && !table && !privateLink && (game && !invitation
                    ? (
                        <details open={!!takeAccountInvitationCode()}>
                            <summary>Use a Rallar account</summary>
                            <Account login={login} asksInvitationCode={asksInvitationCode} />
                        </details>
                    )
                    : <Account login={login} asksInvitationCode={asksInvitationCode} />)}
                {user && !privateLink && !table?.temporary && (
                    <div className="account">
                        Signed in as {user}
                        {!table && <button className="link" onClick={signOut}>Sign out</button>}
                    </div>
                )}
                {table && <Waiting table={table} ready={() => setReady(true)} />}
                {user && !table && !props.friends && !privateLink && (
                    <ChooseTable
                        count={count}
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
    return (
        <>
            <FriendsPanel owner={friends} enabled={true} roomRef={null} scope={scope} />
            <PartyPanel owner={party} friends={friends} />
        </>
    );
}

interface AccountProps {
    readonly login: (form: FormData, register: boolean) => void;
    readonly asksInvitationCode: boolean;
}

function Account({ login, asksInvitationCode }: AccountProps) {
    const linkedCode = takeAccountInvitationCode();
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
            {(asksInvitationCode || linkedCode) && (
                <label>
                    Invitation code, for a new account<input
                        name="invitationCode"
                        defaultValue={linkedCode}
                        maxLength={128}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                    />
                </label>
            )}
            <button className="primary">Sign in</button>
            <button value="register">Create account</button>
        </form>
    );
}

function ChooseTable(
    { link, editLink, enter, game, count }: {
        readonly count: number;
        readonly link: string;
        readonly editLink: (value: string) => void;
        readonly enter: (request: FormData | TableRoom['game'], count?: number) => void;
        readonly game?: TableRoom['game'];
    }
) {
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

function Waiting({ table, ready }: { readonly table: TableRoom; readonly ready: () => void; }) {
    const Help = table.game.help;
    return (
        <>
            <h2>{table.game.name}</h2>
            <Help />
            <TableInvitations table={table} />
            <button className="primary" onClick={ready}>Ready</button>
        </>
    );
}
