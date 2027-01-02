import { useContext, useState } from 'react';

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

import { ContinueButtons } from './kept-table/continue-buttons.tsx';
import { resolveKeptBoard } from './kept-table/kept-table.ts';
import { useRunningTables } from './kept-table/running-tables.ts';
import { TappedTableChoice, TappedTableContext, useTapOpensTable } from './kept-table/turn-alerts/tapped-table.tsx';
import { OpponentsPanel } from './opponents/opponents-panel.tsx';
import { GroupTable, type EndedTable } from './party/group-table.tsx';
import { toEndingStatus } from './party/table-ending.ts';
import { useClosedRoom } from './party/use-closed-room.ts';
import { PrivateEntry } from './private/private-entry.tsx';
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
    const tapped = useContext(TappedTableContext);
    // Only a fresh page brings the stored login back. It loads before the player can open anything else.
    function leave() {
        if (guest) {
            setLeaving(true);
            const limit = new Promise((resolve) => setTimeout(resolve, longestLeaveMs));
            void Promise.race([closed.promise, limit]).then(() =>
                tapped?.visit
                    ? gameNightNavigation.reopenAtTable(tapped.visit)
                    : gameNightNavigation.returnToLibrary(false)
            );
        }
        else {
            props.leave();
        }
    }
    useTapOpensTable(ended !== undefined && !leaving, leave);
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
    const { user, busy, error, table, enter, clearError } = lobby;
    const [ready, setReady] = useState(false);
    const { link, editedLink, editLink, privateLink, invitation } = useTableLink(props.link, clearError);
    const [count, setCount] = useState(2);
    const [choice, choose] = useState(catalogue[0]);
    const game = props.friends ? choice : props.game;
    const selected = table?.game ?? invitation?.game ?? game;
    const Kept = selected && resolveKeptBoard(selected);
    const running = useRunningTables(user, lobby.attempt);
    useTapOpensTable(!table && !busy, props.leave);
    if (table && Kept) {
        return <KeptLobbyTable {...props} Kept={Kept} table={table} lobby={lobby} />;
    }
    if (table && (ready || table.resuming)) {
        return (
            <>
                <TappedTableChoice open={props.leave} />
                <GroupTable table={table} leave={props.leave} onEnd={props.onEnd} />
            </>
        );
    }
    return (
        <main className="page lobby">
            {table && <TappedTableChoice open={props.leave} />}
            <LobbyHeading
                {...props}
                table={table}
                selected={selected}
                invited={invitation?.game}
                isInvalid={!!link && !invitation && !privateLink}
                error={error}
            />
            {!table && !busy && <ContinueButtons tables={running.tables} open={lobby.resume} />}
            <fieldset disabled={busy}>
                {!table && !invitation && (
                    <PrivateEntry
                        privateLink={privateLink}
                        friends={props.friends}
                        game={game}
                        choose={choose}
                        count={count}
                        setCount={setCount}
                        link={link}
                        editLink={editLink}
                        lobby={lobby}
                    />
                )}
                {!privateLink && <AccountAccess lobby={lobby} optional={!!game && !invitation} />}
                {table && <Waiting table={table} ready={() => setReady(true)} onEnd={props.onEnd} />}
                {user && !table && !props.friends && !privateLink && (
                    <ChooseTable
                        count={count}
                        game={props.game}
                        link={editedLink ?? (invitation ? props.link : '')}
                        editLink={editLink}
                        enter={enter}
                    />
                )}
                {user && !table && props.friends && tableRollout.parties && <AccountParty key={user} />}
            </fieldset>
            {user && !table && props.friends && <OpponentsPanel key={user} enter={enter} busy={busy} />}
        </main>
    );
}

interface TableLink {
    readonly link: string;
    readonly editedLink: string | undefined;
    editLink(value: string): void;
    readonly privateLink: ReturnType<typeof readPrivateTableLink>;
    readonly invitation: ReturnType<typeof readInvitation>;
}

function useTableLink(opened: string, clearError: () => void): TableLink {
    const [editedLink, setEditedLink] = useState<string>();
    const link = editedLink ?? opened;
    return {
        link,
        editedLink,
        editLink(value: string) {
            clearError();
            setEditedLink(value);
        },
        privateLink: link ? readPrivateTableLink(link) : undefined,
        invitation: link ? readInvitation(link) : undefined
    };
}

interface KeptLobbyTableProps extends Pick<ActiveLobbyProps, 'leave' | 'onEnd'> {
    readonly Kept: NonNullable<ReturnType<typeof resolveKeptBoard>>;
    readonly table: TableRoom;
    readonly lobby: Pick<ReturnType<typeof useLobby>, 'held' | 'signedOut'>;
}

function KeptLobbyTable({ Kept, table, lobby: { held, signedOut }, leave, onEnd }: KeptLobbyTableProps) {
    return (
        <Kept
            table={table}
            leave={leave}
            signedOut={signedOut}
            endTable={async (ending) => {
                await held.end(ending);
                leave();
            }}
            onEnd={(ended) => {
                if (held.close()) {
                    onEnd(ended);
                }
            }}
        />
    );
}

interface LobbyHeadingProps extends Pick<ActiveLobbyProps, 'leave' | 'game'> {
    readonly table: TableRoom | undefined;
    readonly selected: TableRoom['game'] | undefined;
    readonly invited: TableRoom['game'] | undefined;
    readonly isInvalid: boolean;
    readonly error: string;
}

function LobbyHeading({ leave, game, table, selected, invited, isInvalid, error }: LobbyHeadingProps) {
    return (
        <>
            <button className="link back" onClick={leave}>← Game library</button>
            <h1>{game && !table ? `Play ${game.name} with a friend` : 'Play a friend'}</h1>
            {!table && invited && <p role="status">Invitation to {invited.name}</p>}
            {!table && !error && isInvalid && <p role="alert">Invalid invitation. Paste the original table link.</p>}
            <TableNotice selected={selected} />
            {error && <p role="alert">{error}</p>}
        </>
    );
}

function TableNotice({ selected }: { readonly selected?: TableRoom['game']; }) {
    return (
        <p>
            {selected && resolveKeptBoard(selected)
                ? 'Your game is kept for both of you, from the moment the table is open. Close the page whenever you ' +
                    'like and continue from the library. A private table ends 4 hours after it was opened.'
                : selected && 'counts' in selected
                ? 'Rallar verifies every seat. The game server deals each player a separate view. Leaving ends the table.'
                : (
                    <>
                        Play with someone you trust. {selected && 'The host can cheat by modifying the game in their ' +
                                'browser. The match ends if the host closes the tab.'}
                    </>
                )}
        </p>
    );
}

function AccountAccess(
    { lobby, optional }: { readonly lobby: ReturnType<typeof useLobby>; readonly optional: boolean; }
) {
    const { user, table, login, asksInvitationCode, signOut } = lobby;
    const isTableWaiting = gameNightNavigation.friendTable !== undefined;
    return (
        <>
            {!user && !table && (optional && !isTableWaiting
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
