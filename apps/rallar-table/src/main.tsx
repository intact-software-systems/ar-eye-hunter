import { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { games } from './catalogue.ts';
import './table.css';

const FriendLobby = lazy(async () => ({ default: (await import('./friend-lobby.tsx')).FriendLobby }));
const incoming = location.hash.startsWith('#rallar-room') ? location.href : '';
if (incoming) {
    history.replaceState(null, '', location.pathname);
}
type Selection = { readonly mode: 'setup'; readonly game: typeof games[number]; } | {
    readonly mode: 'friend';
    readonly title?: string;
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
        if (current?.mode === 'friend') {
            return (
                <FriendLobby
                    title={current.title}
                    link={current.link}
                    leave={leave}
                    renderMatch={(table) => {
                        const Friend = table.game.friend;
                        return <Friend table={table} leave={leave} />;
                    }}
                />
            );
        }
        if (current) {
            const Game = current.game.load;
            return (
                <Game
                    leave={leave}
                    friend={() => setCurrent({ mode: 'friend', title: current.game.name, link: '' })}
                />
            );
        }
        return (
            <main className="page library">
                <div className="library-head">
                    <h1>Game library</h1>
                    <button onClick={() => setCurrent({ mode: 'friend', link: '' })}>Join with code</button>
                </div>
                <section className="catalogue">
                    {games.map((game) => (
                        <button
                            key={game.id}
                            className="cover"
                            onClick={() => setCurrent({ mode: 'setup', game })}
                        >
                            <img src={game.image} alt="" />
                            <span className="caption">
                                <small>{game.category} · 2 players</small>
                                <b>{game.name}</b>
                                <span>Play the computer or invite a friend</span>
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
