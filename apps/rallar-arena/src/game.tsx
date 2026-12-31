import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { PublicGame } from '../../../scripts/public-apps/read-public-games.ts';

import type { useFavorites } from './use-favorites.ts';

interface GameProps extends PublicGame {
    readonly favorites: ReturnType<typeof useFavorites>;
}

export function Game({ gameKey, title, app, artwork, description, action, href, favorites }: GameProps) {
    const link = useRef<HTMLAnchorElement>(null);
    const [broken, setBroken] = useState(false);

    useLayoutEffect(() => {
        const saved = history.state;
        if (saved?.gameKey === gameKey && Number.isFinite(saved.scrollY)) {
            link.current?.focus({ preventScroll: true });
            window.scrollTo(0, saved.scrollY);
        }
    }, [gameKey]);

    return (
        <article className="catalogue-card">
            <div className="catalogue-cover">
                {artwork && !broken
                    ? <img loading="lazy" src={artwork} alt="" onError={() => setBroken(true)} />
                    : <span className="monogram" aria-hidden="true">{title[0]}</span>}
                <div className="catalogue-caption">
                    <small>{app === title ? 'Standalone game' : app}</small>
                    <h2>{title}</h2>
                    <span>{description}</span>
                    {href && action
                        ? (
                            <a
                                className="catalogue-action"
                                href={href}
                                ref={link}
                                onClick={() => history.replaceState({ gameKey, scrollY: window.scrollY }, '')}
                            >
                                {action}
                            </a>
                        )
                        : action && <strong>Currently unavailable</strong>}
                </div>
            </div>
            <button
                className="catalogue-favorite"
                aria-label={'Favorite ' + title}
                aria-pressed={favorites.saved.has(gameKey)}
                disabled={favorites.disabled}
                onClick={() => void favorites.toggle(gameKey)}
            />
        </article>
    );
}
