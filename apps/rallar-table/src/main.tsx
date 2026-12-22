import { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';

import './table.css';

const games = [{
    name: 'Checkers',
    image: '/checkers.webp',
    category: 'Strategy',
    load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame }))
}];

function RallarTable() {
    const [current, setCurrent] = useState<typeof games[number]>();
    const Game = current?.load;
    return (
        <>
            <header>
                <span className="logo" aria-hidden="true" />Rallar Table
            </header>
            {Game
                ? (
                    <Suspense fallback={<p role="status">Loading table…</p>}>
                        <Game leave={() => setCurrent(undefined)} />
                    </Suspense>
                )
                : (
                    <main className="page library">
                        <h1>Game library</h1>
                        <section className="catalogue">
                            {games.map((game) => (
                                <button
                                    key={game.name}
                                    className="cover"
                                    onClick={() => setCurrent(game)}
                                >
                                    <img src={game.image} alt="" />
                                    <span className="caption">
                                        <small>{game.category} · 2 players</small>
                                        <b>{game.name}</b>
                                        <span>Play against the computer</span>
                                        <em>Choose game　↗</em>
                                    </span>
                                </button>
                            ))}
                        </section>
                    </main>
                )}
        </>
    );
}
createRoot(document.getElementById('root')!).render(<RallarTable />);
