import {
    lazy,
    Suspense,
    useLayoutEffect,
    useState
} from 'react';
import { createRoot } from 'react-dom/client';

import type { catalogue } from './catalogue.ts';
import { gameNightNavigation } from './game-night/game-night-navigation.ts';
import { GameLibrary } from './library/game-library.tsx';
import type { SavedSetup } from './library/library-preferences.ts';
import './table.css';

const Lobby = lazy(async () => ({ default: (await import('./game-night/lobby.tsx')).Lobby }));
const enabled = import.meta.env.VITE_GAME_NIGHT === 'true';
const FriendLobby = lazy(async () => ({ default: (await import('./friend-lobby.tsx')).FriendLobby }));
const ScanInvitation = lazy(async () => ({ default: (await import('./scan-invitation.tsx')).ScanInvitation }));
const incoming = gameNightNavigation.takeInvitation();

type Selection = { readonly mode: 'night'; readonly link: string; } | { readonly mode: 'scan'; } | {
    readonly mode: 'setup';
    readonly previous?: SavedSetup;
    readonly game: typeof catalogue[number];
} | {
    readonly mode: 'friend';
    readonly friends?: boolean;
    readonly game?: typeof catalogue[number];
    readonly link: string;
};

function invitationScreen(link: string): Selection {
    return URL.parse(link)?.hash.startsWith('#rallar-event') ? { mode: 'night', link } : { mode: 'friend', link };
}

function RallarTable() {
    const [current, setCurrent] = useState<Selection | undefined>(
        incoming ? invitationScreen(incoming) : (gameNightNavigation.active ? { mode: 'night', link: '' } : undefined)
    );
    useLayoutEffect(() => {
        function openInvitation() {
            const invitation = gameNightNavigation.takeInvitation();
            if (invitation && !current) {
                setCurrent(invitationScreen(invitation));
            }
        }
        window.addEventListener('hashchange', openInvitation);
        return () => window.removeEventListener('hashchange', openInvitation);
    }, [current]);
    function leave() {
        setCurrent(undefined);
    }
    function resume() {
        if (!gameNightNavigation.paused) {
            return;
        }
        gameNightNavigation.activate(gameNightNavigation.paused);
        setCurrent({ mode: 'night', link: '' });
    }
    return (
        <>
            <header>
                <span className="logo" aria-hidden="true" />Rallar Table
            </header>
            <Suspense fallback={<p role="status">Loading table…</p>}>
                <Screen current={current} setCurrent={setCurrent} leave={leave} resume={resume} />
            </Suspense>
        </>
    );
}

interface ScreenProps {
    readonly current: Selection | undefined;
    setCurrent(selection: Selection): void;
    leave(): void;
    resume(): void;
}

function Screen({ current, setCurrent, leave, resume }: ScreenProps) {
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
    return (
        <GameLibrary
            host={enabled ? () => setCurrent({ mode: 'night', link: '' }) : undefined}
            scan={() => setCurrent({ mode: 'scan' })}
            join={() => setCurrent({ mode: 'friend', link: '' })}
            open={(game, previous) => setCurrent({ mode: 'setup', game, previous })}
        >
            {enabled && gameNightNavigation.paused && <button onClick={resume}>Resume Game Night</button>}
            <button onClick={() => setCurrent({ mode: 'friend', link: '', friends: true })}>
                Play with friends
            </button>
        </GameLibrary>
    );
}
const root = createRoot(document.getElementById('root')!);
root.render(<RallarTable />);
if (import.meta.hot) {
    import.meta.hot.dispose(() => root.unmount());
}
