import {
    lazy,
    Suspense,
    useState
} from 'react';
import { createRoot } from 'react-dom/client';

import type { catalogue } from './catalogue.ts';
import { GameLibrary } from './library/game-library.tsx';
import type { SavedSetup } from './library/library-preferences.ts';
import './table.css';

const FriendLobby = lazy(async () => ({ default: (await import('./friend-lobby.tsx')).FriendLobby }));
const ScanInvitation = lazy(async () => ({ default: (await import('./scan-invitation.tsx')).ScanInvitation }));
const incoming = location.hash.startsWith('#rallar-') ? location.href : '';
if (incoming) {
    history.replaceState(null, '', location.pathname);
}
type Selection = { readonly mode: 'scan'; } | {
    readonly mode: 'setup';
    readonly previous?: SavedSetup;
    readonly game: typeof catalogue[number];
} | {
    readonly mode: 'friend';
    readonly friends?: boolean;
    readonly game?: typeof catalogue[number];
    readonly link: string;
};
function RallarTable() {
    const [current, setCurrent] = useState<Selection | undefined>(
        incoming ? { mode: 'friend', link: incoming } : undefined
    );
    function leave() {
        setCurrent(undefined);
    }
    function screen() {
        if (current?.mode === 'scan') {
            return <ScanInvitation cancel={leave} open={(link) => setCurrent({ mode: 'friend', link })} />;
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
                scan={() => setCurrent({ mode: 'scan' })}
                join={() => setCurrent({ mode: 'friend', link: '' })}
                open={(game, previous) => setCurrent({ mode: 'setup', game, previous })}
            >
                <button onClick={() => setCurrent({ mode: 'friend', link: '', friends: true })}>
                    Play with friends
                </button>
            </GameLibrary>
        );
    }
    return (
        <>
            <header>
                <span className="logo" aria-hidden="true" />Rallar Table
            </header>
            <Suspense fallback={<p role="status">Loading table…</p>}>{screen()}</Suspense>
        </>
    );
}
const root = createRoot(document.getElementById('root')!);
root.render(<RallarTable />);
if (import.meta.hot) {
    import.meta.hot.dispose(() => root.unmount());
}
