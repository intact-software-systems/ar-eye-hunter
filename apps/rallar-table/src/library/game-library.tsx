import {
    useEffect,
    useState,
    type ReactNode
} from 'react';

import { CatalogueCard, CatalogueHeading } from '@shared-react/game-catalogue/game-catalogue.tsx';

import { catalogue, playerCounts } from '../catalogue.ts';
import { type LibraryPreferences, type SavedSetup } from './library-preferences.ts';
import { library, useLibraryOwner } from './library-store.ts';
import './library.css';

interface GameLibraryProps {
    readonly host: (() => void) | undefined;
    scan(): void;
    join(): void;
    open(game: typeof catalogue[number], previous?: SavedSetup): void;
    readonly children?: ReactNode;
}

export function GameLibrary({ scan, join, open, children, host }: GameLibraryProps) {
    const owner = useLibraryOwner();
    return (
        <main className="catalogue-page">
            <CatalogueHeading title="Game library">
                <button onClick={scan}>Scan QR code</button>
                <button onClick={join}>Join with code</button>
                {children}
                {host && <button onClick={host}>Host Game Night</button>}
            </CatalogueHeading>
            <Collection key={owner} owner={owner} open={open} />
        </main>
    );
}

function Collection({ owner, open }: Pick<GameLibraryProps, 'open'> & { readonly owner: string; }) {
    const [preferences, setPreferences] = useState<LibraryPreferences>();
    useEffect(() => {
        let active = true;
        void library.read(owner).then((value) => {
            if (active) {
                setPreferences(value);
            }
        });
        return () => {
            active = false;
        };
    }, [owner]);
    const [pending, setPending] = useState(0);
    function save(value: LibraryPreferences) {
        setPreferences(value);
        setPending((count) => count + 1);
        void library.save(owner, value).finally(() => setPending((count) => count - 1));
    }
    const { favorites, recent } = preferences ?? { favorites: [], recent: [] };

    function toggle(id: string) {
        save({
            recent,
            favorites: favorites.includes(id) ? favorites.filter((key) => key !== id) : [...favorites, id]
        });
    }
    return (
        <>
            <Shortcuts
                owner={owner}
                favorites={favorites}
                recent={recent}
                open={open}
                clear={() => save({ favorites, recent: [] })}
            />
            <section className="catalogue-grid" aria-label="All games" aria-busy={!preferences || pending > 0}>
                {catalogue.map((game) => (
                    <CatalogueCard
                        key={game.id}
                        id={game.id}
                        image={game.image}
                        category={game.category + ' · ' + playerCounts(game).join('/') + ' players'}
                        title={game.name}
                        description={game.objective}
                        action="Choose game"
                        onClick={() => open(game)}
                        favorite={{
                            checked: favorites.includes(game.id),
                            disabled: !preferences,
                            onChange: () => toggle(game.id)
                        }}
                    />
                ))}
            </section>
        </>
    );
}
interface ShortcutProps extends LibraryPreferences, Pick<GameLibraryProps, 'open'> {
    readonly owner: string;
    clear(): void;
}

function Shortcuts({ owner, favorites, recent, open, clear }: ShortcutProps) {
    const pinned = favorites.filter((id) => !recent.some((entry) => entry.id === id));
    function shortcut(id: string) {
        const game = catalogue.find((game) => game.id === id);
        if (!game) {
            return null;
        }
        return (
            <a
                key={id}
                href={'#' + id}
                onClick={(event) => {
                    event.preventDefault();
                    const previous = recent.find((entry) => entry.id === id);
                    open(game, previous && { ...previous, owner });
                }}
            >
                <img src={game.image} alt="" />
                {game.name}
            </a>
        );
    }
    return (
        <>
            {recent.length > 0 && (
                <section className="shortcuts" aria-label="Play again">
                    <h2>Play again</h2>
                    {recent.map((game) => shortcut(game.id))}
                    <button className="link" onClick={clear}>Clear recents</button>
                </section>
            )}
            {pinned.length > 0 && (
                <section className="shortcuts" aria-label="Favorites">
                    <h2>Favorites</h2>
                    {pinned.map(shortcut)}
                </section>
            )}
        </>
    );
}
