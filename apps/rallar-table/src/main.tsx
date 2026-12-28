import {
    lazy,
    Suspense,
    useCallback,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import { createRoot } from 'react-dom/client';

import type { catalogue } from './catalogue.ts';
import { TableAlertsOpened } from './game-night/alerts/table-alerts-opened.tsx';
import { gameNightNavigation, type GameNightScreen } from './game-night/game-night-navigation.ts';
import { useRoomVisits } from './game-night/game-night-visits.ts';
import { tableRollout } from './game-night/table-rollout.ts';
import { checkersGame, fourInARowGame } from './games.ts';
import { InstallTable, TableInstallation } from './install/install-table.tsx';
import { startTableWorker } from './install/start-table-worker.ts';
import { GameLibrary } from './library/game-library.tsx';
import type { SavedSetup } from './library/library-preferences.ts';
import { LocalNavigation, LocalPath, type LocalEntry } from './local/local-navigation.ts';
import './table.css';

const Diagnostics = import.meta.env.VITE_TABLE_DIAGNOSTICS === 'true'
    ? lazy(async () => ({ default: (await import('./diagnostics/diagnostics.tsx')).Diagnostics }))
    : undefined;
const Lobby = lazy(async () => ({ default: (await import('./game-night/lobby.tsx')).Lobby }));
const Gathering = lazy(async () => ({ default: (await import('./game-night/gathering/gathering.tsx')).Gathering }));
const PairParty = lazy(async () => ({ default: (await import('./game-night/gathering/gathering.tsx')).PairParty }));
const Display = lazy(async () => ({ default: (await import('./game-night/display/display.tsx')).Display }));
const enabled = import.meta.env.VITE_GAME_NIGHT === 'true';
const nearbyEnabled = enabled && tableRollout.nearby;
const partiesEnabled = enabled && tableRollout.parties;
const showDisplay = enabled && tableRollout.showStandings;
const FriendLobby = lazy(async () => ({ default: (await import('./friend-lobby.tsx')).FriendLobby }));
const ScanInvitation = lazy(async () => ({ default: (await import('./scan-invitation.tsx')).ScanInvitation }));
const launch = gameNightNavigation.takeAlert() ?? gameNightNavigation.alert;
if (enabled && launch && !gameNightNavigation.active) {
    gameNightNavigation.openAlert(launch);
}
const incoming = gameNightNavigation.takeInvitation();

type Selection =
    | GameNightScreen
    | { readonly mode: 'scan'; }
    | {
        readonly mode: 'setup';
        readonly previous?: SavedSetup;
        readonly game: typeof catalogue[number];
    }
    | {
        readonly mode: 'friend';
        readonly friends?: boolean;
        readonly game?: typeof catalogue[number];
        readonly link: string;
    };

function invitationScreen(link: string): Selection {
    const fragment = URL.parse(link)?.hash;
    if (fragment?.startsWith('#rallar-pair?')) {
        return { mode: 'pair', link };
    }
    if (fragment?.startsWith('#rallar-party?')) {
        return { mode: 'gathering', action: 'link', value: link };
    }
    return fragment?.startsWith('#rallar-event') ? { mode: 'night', link } : { mode: 'friend', link };
}

function RallarTable() {
    const visits = useRoomVisits(enabled, 'game-night');
    const [other, setOther] = useState<Selection | undefined>(() =>
        incoming ? invitationScreen(incoming) : gameNightNavigation.shortcut(query, nearbyEnabled, partiesEnabled)
    );
    const { current, setCurrent, navigation } = useLocalPath(other, setOther);
    const open = useCallback(() => setOther({ mode: 'night', link: '' }), []);
    useLayoutEffect(() => {
        function openInvitation() {
            if (!enabled) {
                // The alerts listener is inactive, but still scrub incoming fragments.
                gameNightNavigation.takeAlert();
            }
            const invitation = gameNightNavigation.takeInvitation();
            const next = invitation && invitationScreen(invitation);
            if (next && (!current || (current.mode === 'gathering' && next.mode === 'pair'))) {
                setCurrent(next);
            }
        }
        window.addEventListener('hashchange', openInvitation);
        return () => window.removeEventListener('hashchange', openInvitation);
    }, [current]);
    function leave() {
        setOther(undefined);
    }
    return (
        <>
            <header>
                <span className="logo" aria-hidden="true" />Rallar Table
                {Diagnostics && (
                    <Suspense fallback={null}>
                        <Diagnostics />
                    </Suspense>
                )}
            </header>
            <TableAlertsOpened enabled={enabled} visits={visits} launch={launch} library={!current} open={open}>
                <Suspense fallback={<p role="status">Loading table…</p>}>
                    <LocalPath.Provider value={navigation}>
                        <Screen
                            visits={visits}
                            current={current}
                            setCurrent={setCurrent}
                            leave={navigation?.library ?? leave}
                        />
                        {navigation?.overlay === 'leave' && <LeaveDialog navigation={navigation} />}
                    </LocalPath.Provider>
                </Suspense>
            </TableAlertsOpened>
        </>
    );
}

function useLocalPath(other: Selection | undefined, setOther: (selection: Selection) => void) {
    const [entry, publish] = useState<LocalEntry>({ screen: 'library' });
    const [navigation] = useState(() => new LocalNavigation(window, publish));
    const [selection, select] = useState<Extract<Selection, { mode: 'setup'; }>>();
    const scroll = useRef(0);
    const active = !other;
    useLayoutEffect(() => active ? navigation.listen() : undefined, [active, navigation]);
    useLayoutEffect(() => {
        if (active && entry.screen === 'library' && selection) {
            document.getElementById(selection.game.id)?.focus({ preventScroll: true });
            window.scrollTo(0, scroll.current);
        }
    }, [entry.screen, active, selection]);
    function setCurrent(next: Selection) {
        if (next.mode === 'setup' && (next.game.id === checkersGame.id || next.game.id === fourInARowGame.id)) {
            scroll.current = window.scrollY;
            select(next);
            navigation.choose();
        }
        else {
            if (navigation.screen !== 'library') {
                navigation.library();
            }
            setOther(next);
        }
    }
    const current = other ?? (entry.screen === 'library' ? undefined : selection);
    return { current, setCurrent, navigation: active && current ? navigation : undefined };
}

function LeaveDialog({ navigation }: { readonly navigation: LocalNavigation; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, []);
    return (
        <dialog
            ref={dialog}
            aria-labelledby="leave-prompt"
            onCancel={(event) => {
                event.preventDefault();
                navigation.back();
            }}
        >
            <h2 id="leave-prompt">Leave this game? Your moves will be lost.</h2>
            <button className="primary" onClick={navigation.back}>Stay</button>
            <button onClick={navigation.leave}>Leave</button>
        </dialog>
    );
}

interface ScreenProps {
    readonly current: Selection | undefined;
    readonly visits: readonly string[];
    setCurrent(selection: Selection): void;
    leave(): void;
}

function Screen({ current, setCurrent, leave, visits }: ScreenProps) {
    if (current?.mode === 'pair') {
        return <PairParty link={current.link} openNight={() => setCurrent({ mode: 'night', link: '' })} />;
    }
    if (current?.mode === 'gathering') {
        return (
            <Gathering
                action={current.action}
                value={current.value}
                openNight={() => setCurrent({ mode: 'night', link: '' })}
            />
        );
    }
    if (current?.mode === 'night') {
        return enabled ? <Lobby link={current.link} /> : (
            <main className="page lobby">
                <p role="alert">Game Night is disabled on this site.</p>
                <button onClick={leave}>Back to library</button>
            </main>
        );
    }
    if (current?.mode === 'scan') {
        return <ScanInvitation cancel={leave} open={(link) => setCurrent(invitationScreen(link))} />;
    }
    if (current?.mode === 'friend') {
        return <FriendLobby friends={current.friends} game={current.game} link={current.link} leave={leave} />;
    }
    if (current) {
        const Game = current.game.load;
        return (
            <Game
                previous={current.previous}
                game={current.game}
                leave={leave}
                friend={() => setCurrent({ mode: 'friend', game: current.game, link: '' })}
            />
        );
    }
    return <Library setCurrent={setCurrent} visits={visits} />;
}

function Library({ setCurrent, visits }: Pick<ScreenProps, 'setCurrent' | 'visits'>) {
    const parties = useRoomVisits(partiesEnabled, 'party');
    function resume(groupId: string) {
        gameNightNavigation.activate(groupId);
        setCurrent({ mode: 'night', link: '' });
    }
    return (
        <GameLibrary
            host={enabled ? () => setCurrent({ mode: 'night', link: '' }) : undefined}
            scan={() => setCurrent({ mode: 'scan' })}
            join={() => setCurrent({ mode: 'friend', link: '' })}
            open={(game, previous) => setCurrent({ mode: 'setup', game, previous })}
        >
            {nearbyEnabled && (
                <button onClick={() => setCurrent({ mode: 'gathering', action: 'find', value: '' })}>
                    Find nearby
                </button>
            )}
            {partiesEnabled && (
                <button onClick={() => setCurrent({ mode: 'gathering', action: 'host', value: '' })}>Host party</button>
            )}
            {parties.map((groupId, index) => (
                <button
                    key={groupId}
                    onClick={() => setCurrent({ mode: 'gathering', action: 'resume', value: groupId })}
                >
                    {index === 0 ? 'Resume party' : 'Resume party · earlier visit ' + index}
                </button>
            ))}
            {visits.map((groupId, index) => (
                <button key={groupId} onClick={() => resume(groupId)}>
                    {index === 0 ? 'Resume Game Night' : 'Resume Game Night · earlier visit ' + index}
                </button>
            ))}
            <button onClick={() => setCurrent({ mode: 'friend', link: '', friends: true })}>
                Play with friends
            </button>
            {showDisplay && <button onClick={() => location.assign('/?display')}>Show on TV</button>}
            {enabled && <button onClick={() => location.assign('/?station')}>Shared station</button>}
            <InstallTable />
        </GameLibrary>
    );
}
void startTableWorker();
const root = createRoot(document.getElementById('root')!);
const query = new URLSearchParams(location.search);
const station = enabled && query.has('station');
root.render(
    station || (showDisplay && query.has('display'))
        ? (
            <Suspense fallback={<p role="status">Opening display…</p>}>
                <Display station={station} />
            </Suspense>
        )
        : (
            <TableInstallation>
                <RallarTable />
            </TableInstallation>
        )
);
if (import.meta.hot) {
    import.meta.hot.dispose(() => root.unmount());
}
