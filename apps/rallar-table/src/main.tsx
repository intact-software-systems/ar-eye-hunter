import {
    lazy,
    Suspense,
    useState
} from 'react';
import { createRoot } from 'react-dom/client';

import { catalogue, playerCounts } from './catalogue.ts';
import './table.css';

const FriendLobby = lazy(async () => ({ default: (await import('./friend-lobby.tsx')).FriendLobby }));
const ScanInvitation = lazy(async () => ({ default: (await import('./scan-invitation.tsx')).ScanInvitation }));
const incoming = location.hash.startsWith('#rallar-') ? location.href : '';
if (incoming) {
    history.replaceState(null, '', location.pathname);
}
type Selection = { readonly mode: 'scan'; } | { readonly mode: 'setup'; readonly game: typeof catalogue[number]; } | {
    readonly mode: 'friend';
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
            return <FriendLobby game={current.game} link={current.link} leave={leave} />;
        }
        if (current) {
            const Game = current.game.load;
            return (
                <Game
                    game={current.game}
                    leave={leave}
                    friend={() => setCurrent({ mode: 'friend', game: current.game, link: '' })}
                />
            );
        }
        return (
            <main className="page library">
                <div className="library-head">
                    <h1>Game library</h1>
                    <div className="join-actions">
                        <button onClick={() => setCurrent({ mode: 'scan' })}>Scan QR code</button>
                        <button onClick={() => setCurrent({ mode: 'friend', link: '' })}>Join with code</button>
                    </div>
                </div>
                <section className="catalogue">
                    {catalogue.map((game) => (
                        <button
                            key={game.id}
                            className="cover"
                            onClick={() => setCurrent({ mode: 'setup', game })}
                        >
                            <img src={game.image} alt="" />
                            <span className="caption">
                                <small>{game.category} · {playerCounts(game).join('/')} players</small>
                                <b>{game.name}</b>
                                <span>{game.objective}</span>
                                <em>Choose game　↗</em>
                            </span>
                        </button>
                    ))}
                </section>
            </main>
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
