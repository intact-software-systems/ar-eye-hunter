import { useContext, useState } from 'react';

import { AccountAccess } from './accounts/account-access.tsx';
import { AccountTables } from './accounts/account-tables.tsx';
import { catalogue } from './catalogue.ts';
import { gameNightNavigation } from './game-night/game-night-navigation.ts';

import { ContinueButtons } from './kept-table/continue-buttons.tsx';
import { HeldTable } from './kept-table/held-table.ts';
import { resolveKeptBoard } from './kept-table/kept-table.ts';
import { useRunningTables } from './kept-table/running-tables.ts';
import {
    TappedTableChoice,
    TappedTableContext,
    TapWithoutTable,
    useTapOpensTable
} from './kept-table/turn-alerts/tapped-table.tsx';
import { OpponentsPanel } from './opponents/opponents-panel.tsx';
import { GroupTable, type EndedTable } from './party/group-table.tsx';
import { toEndingStatus } from './party/table-ending.ts';
import { useClosedRoom } from './party/use-closed-room.ts';
import { PrivateEntry } from './private/private-entry.tsx';
import { readInvitation, readPrivateTableLink } from './read-invitation.ts';
import { TableInvitations } from './table-invitation.tsx';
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
    const [held] = useState(() => new HeldTable());
    const tapped = useContext(TappedTableContext);
    // Only a fresh page brings the stored login back. It loads before the player can open anything else.
    function leave() {
        if (guest) {
            setLeaving(true);
            // The reload would cut an end short that the server does not have yet.
            const limit = held.settle().then(() => new Promise((resolve) => setTimeout(resolve, longestLeaveMs)));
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
        return <Departure status="Leaving the table…" />;
    }
    if (!ended) {
        return (
            <ActiveLobby
                {...props}
                held={held}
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

/** Nothing can be opened here until it is over. */
function Departure({ status }: { readonly status: string; }) {
    return (
        <main className="page lobby">
            <p role="status">{status}</p>
        </main>
    );
}

interface ActiveLobbyProps extends Omit<LobbyProps, 'leave'>, LobbyLifecycle {
    readonly onEnd: (ended: EndedTable) => void;
}

function ActiveLobby(props: ActiveLobbyProps) {
    const lobby = useLobby(props);
    const { table } = lobby;
    const [ready, setReady] = useState(false);
    const Kept = table && resolveKeptBoard(table.game);
    if (lobby.isSigningOut) {
        return <Departure status="Signing out…" />;
    }
    if (table && Kept) {
        return <KeptLobbyTable {...props} Kept={Kept} table={table} lobby={lobby} />;
    }
    if (table && (ready || table.resuming)) {
        return <PageTable table={table} leave={props.leave} onEnd={props.onEnd} />;
    }
    return <TableEntry {...props} lobby={lobby} ready={() => setReady(true)} />;
}

interface TableEntryProps extends ActiveLobbyProps {
    readonly lobby: ReturnType<typeof useLobby>;
    readonly ready: () => void;
}

/** Everything that leads to a table, until its game is in view. */
function TableEntry({ lobby, ready, ...props }: TableEntryProps) {
    const { user, busy, error, table, enter, clearError } = lobby;
    const { link, editedLink, editLink, privateLink, invitation } = useTableLink(props.link, clearError);
    const [count, setCount] = useState(2);
    const [choice, choose] = useState(catalogue[0]);
    const game = props.friends ? choice : props.game;
    const selected = table?.game ?? invitation?.game ?? game;
    const running = useRunningTables(user, lobby.attempt);
    return (
        <main className="page lobby">
            <LobbyHeading
                {...props}
                table={table}
                selected={selected}
                invited={invitation?.game}
                isInvalid={!!link && !invitation && !privateLink}
                error={error}
            />
            {!table && (
                // While the lobby has no connection it is busy, and says why. Leaving loses nothing then.
                <TapWithoutTable canLeave={!busy || error !== ''} hasInvitation={link !== ''} leave={props.leave} />
            )}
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
                {table && <Waiting {...props} table={table} ready={ready} />}
                {user && !table && (props.friends || !privateLink) && (
                    <AccountTables
                        key={user}
                        count={count}
                        friends={props.friends}
                        game={props.game}
                        link={editedLink ?? (invitation ? props.link : '')}
                        editLink={editLink}
                        enter={enter}
                    />
                )}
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

interface KeptLobbyTableProps extends Pick<ActiveLobbyProps, 'held' | 'leave' | 'onEnd'> {
    readonly Kept: NonNullable<ReturnType<typeof resolveKeptBoard>>;
    readonly table: TableRoom;
    readonly lobby: Pick<ReturnType<typeof useLobby>, 'endTable' | 'signedOut'>;
}

function KeptLobbyTable({ Kept, table, lobby, held, leave, onEnd }: KeptLobbyTableProps) {
    return (
        <Kept
            table={table}
            leave={leave}
            signedOut={lobby.signedOut}
            endTable={lobby.endTable}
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

/** A game that lives in the pages of its players, and ends with them. */
function PageTable(props: Pick<ActiveLobbyProps, 'leave' | 'onEnd'> & { readonly table: TableRoom; }) {
    return (
        <>
            <TappedTableChoice open={props.leave} />
            <GroupTable {...props} />
        </>
    );
}

interface WaitingProps extends Pick<ActiveLobbyProps, 'leave' | 'onEnd'> {
    readonly table: TableRoom;
    readonly ready: () => void;
}

function Waiting({ table, ready, leave, onEnd }: WaitingProps) {
    const Help = table.game.help;
    useClosedRoom({
        table,
        waiting: !table.creator,
        closed: () => onEnd({ title: table.game.name, result: undefined, status: toEndingStatus('', table.count) }),
        lose: () => {/* The next read tries again. */}
    });
    return (
        <>
            <TappedTableChoice open={leave} />
            <h2>{table.game.name}</h2>
            <Help />
            <TableInvitations table={table} />
            <button className="primary" onClick={ready}>Ready</button>
        </>
    );
}
