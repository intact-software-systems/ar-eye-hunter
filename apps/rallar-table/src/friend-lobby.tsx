import { useState } from 'react';

import { FriendsPanel } from '@shared-react/friends-panel.tsx';
import { PartyPanel } from '@shared-react/party-panel.tsx';
import { FORGOTTEN_PASSWORD_HINT } from '@shared-web/browser/auth/forgotten-password-hint.ts';
import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';

import { catalogue } from './catalogue.ts';
import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import { tableRollout } from './game-night/table-rollout.ts';
import { OpponentsPanel } from './opponents/opponents-panel.tsx';
import { GroupTable, type EndedTable } from './party/group-table.tsx';
import {
    newTableReferee,
    RefereeChoice,
    RefereeNotice
} from './party/referee-choice.tsx';
import { toEndingStatus } from './party/table-ending.ts';
import { useClosedRoom } from './party/use-closed-room.ts';
import { PrivateEntry } from './private/private-entry.tsx';
import {
    isClassic,
    resolveAuthority,
    type FriendAuthority
} from './private/private-table-rules.ts';
import { readInvitation, readPrivateTableLink } from './read-invitation.ts';
import { TableInvitations } from './table-invitation.tsx';
import { scope } from './table-participants.ts';
import type { TableRoom } from './table-room.ts';
import { useLobby, type LobbyLifecycle } from './use-lobby.ts';

/** The library opens after this time even when the server has not confirmed that the player left. */
const longestLeaveMs = 3_000;

interface LobbyProps {
    readonly friends?: boolean;
    readonly game?: TableRoom['game'];
    readonly link: string;
    readonly leave: () => void;
}

export function FriendLobby(props: LobbyProps) {
    const [ended, setEnded] = useState<EndedTable>();
    const [leaving, setLeaving] = useState(false);
    const [guest, setGuest] = useState(() => !!gameNightNavigation.friendTable?.privateSeat);
    const [closed] = useState(() => Promise.withResolvers<void>());
    // Only a fresh page brings the stored login back. It loads before the player can open anything else.
    function leave() {
        if (guest) {
            setLeaving(true);
            const limit = new Promise((resolve) => setTimeout(resolve, longestLeaveMs));
            void Promise.race([closed.promise, limit]).then(() => gameNightNavigation.returnToLibrary(false));
        }
        else {
            props.leave();
        }
    }
    if (leaving) {
        return (
            <main className="page lobby">
                <p role="status">Leaving the table…</p>
            </main>
        );
    }
    if (!ended) {
        return (
            <ActiveLobby
                {...props}
                leave={leave}
                becameGuest={() => setGuest(true)}
                closed={closed.resolve}
                onEnd={setEnded}
            />
        );
    }
    return (
        <main className="page lobby">
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{ended.title}</h1>
            {ended.result && <p>{ended.result}</p>}
            <p role="status">{ended.status}</p>
        </main>
    );
}

interface ActiveLobbyProps extends LobbyProps, LobbyLifecycle {
    readonly onEnd: (ended: EndedTable) => void;
}

function ActiveLobby(props: ActiveLobbyProps) {
    const lobby = useLobby(props);
    const { table } = lobby;
    const [ready, setReady] = useState(false);
    if (table && (ready || table.resuming)) {
        return <GroupTable table={table} leave={props.leave} onEnd={props.onEnd} />;
    }
    return <LobbyEntry {...props} lobby={lobby} ready={() => setReady(true)} />;
}

interface LobbyEntryProps extends ActiveLobbyProps {
    readonly lobby: ReturnType<typeof useLobby>;
    ready(): void;
}

function useLobbyDraft(props: LobbyEntryProps) {
    const [editedLink, setEditedLink] = useState<string>();
    function editLink(value: string) {
        props.lobby.clearError();
        setEditedLink(value);
    }
    const link = editedLink ?? props.link;
    const [count, setCount] = useState(2);
    const privateLink = link ? readPrivateTableLink(link) : undefined;
    const invitation = link ? readInvitation(link) : undefined;
    const [choice, choose] = useState(catalogue[0]);
    const game = props.friends ? choice : props.game;
    const [classic, setClassic] = useState<FriendAuthority>(newTableReferee);
    const authority = game ? resolveAuthority(game.id, classic) : classic;
    return { link, editLink, privateLink, invitation, game, choose, count, setCount, authority, setClassic };
}

function LobbyEntry(props: LobbyEntryProps) {
    const { lobby } = props;
    const { user, busy, error, table, enter } = lobby;
    const draft = useLobbyDraft(props);
    const { link, privateLink, invitation, game, count, authority, setClassic } = draft;
    return (
        <main className="page lobby">
            <button className="link back" onClick={props.leave}>← Game library</button>
            <h1>{props.game && !table ? `Play ${props.game.name} with a friend` : 'Play a friend'}</h1>
            {!table && invitation && <p role="status">Invitation to {invitation.game.name}</p>}
            {!table && !error && link && !invitation && !privateLink && (
                <p role="alert">Invalid invitation. Paste the original table link.</p>
            )}
            {table && <RefereeNotice authority={table.authority} />}
            {error && <p role="alert">{error}</p>}
            <fieldset disabled={busy}>
                {!table && !link && game && (
                    <>
                        {isClassic(game.id) && (
                            <RefereeChoice label="Referee" authority={authority} choose={setClassic} />
                        )}
                        <RefereeNotice authority={authority} />
                    </>
                )}
                {!table && !invitation && <PrivateEntry {...draft} friends={props.friends} lobby={lobby} />}
                {!privateLink && <AccountAccess lobby={lobby} optional={!!game && !invitation} />}
                {table && <Waiting table={table} ready={props.ready} onEnd={props.onEnd} />}
                {user && !table && !props.friends && !privateLink && (
                    <ChooseTable
                        authority={authority}
                        count={count}
                        game={link ? undefined : props.game}
                        link={link}
                        editLink={draft.editLink}
                        enter={enter}
                    />
                )}
                {user && !table && props.friends && tableRollout.parties && <AccountParty key={user} />}
            </fieldset>
            {user && !table && props.friends && <OpponentsPanel key={user} enter={enter} busy={busy} />}
        </main>
    );
}

function AccountAccess(
    { lobby, optional }: { readonly lobby: ReturnType<typeof useLobby>; readonly optional: boolean; }
) {
    const { user, table, login, asksInvitationCode, signOut } = lobby;
    return (
        <>
            {!user && !table && (optional
                ? (
                    <details open={!!takeAccountInvitationCode()}>
                        <summary>Use a Rallar account</summary>
                        <Account login={login} asksInvitationCode={asksInvitationCode} />
                    </details>
                )
                : <Account login={login} asksInvitationCode={asksInvitationCode} />)}
            {user && !table?.temporary && (
                <div className="account">
                    Signed in as {user}
                    {!table && <button className="link" onClick={signOut}>Sign out</button>}
                </div>
            )}
        </>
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
            <p>{FORGOTTEN_PASSWORD_HINT}</p>
        </form>
    );
}

function ChooseTable(
    { link, editLink, enter, game, count, authority }: {
        readonly authority: FriendAuthority;
        readonly count: number;
        readonly link: string;
        readonly editLink: (value: string) => void;
        readonly enter: ReturnType<typeof useLobby>['enter'];
        readonly game?: TableRoom['game'];
    }
) {
    return (
        <>
            {game && (
                <>
                    <button onClick={() => enter({ game, playerCount: count, authority })}>Create table</button>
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

interface WaitingProps extends Pick<ActiveLobbyProps, 'onEnd'> {
    readonly table: TableRoom;
    readonly ready: () => void;
}

function Waiting({ table, ready, onEnd }: WaitingProps) {
    const Help = table.game.help;
    useClosedRoom({
        table,
        waiting: !table.creator,
        closed: () => onEnd({ title: table.game.name, result: undefined, status: toEndingStatus('', table.count) }),
        lose: () => {/* The next read tries again. */}
    });
    return (
        <>
            <h2>{table.game.name}</h2>
            <Help />
            <TableInvitations table={table} />
            <button className="primary" onClick={ready}>Ready</button>
        </>
    );
}
