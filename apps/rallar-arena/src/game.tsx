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
        <article>
            <div className="art">
                {artwork && !broken
                    ? <img src={artwork} alt="" onError={() => setBroken(true)} />
                    : <span aria-hidden="true">{title[0]}</span>}
            </div>
            <div className="info">
                <h2>{title}</h2>
                <p>{description}</p>
                {app !== title && <p className="parent">{href ? `Choose ${title} in ${app}.` : app}</p>}
                {href && action
                    ? (
                        <a
                            href={href}
                            ref={link}
                            onClick={() => history.replaceState({ gameKey, scrollY: window.scrollY }, '')}
                        >
                            {action}
                            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M4 12h16m-7-7 7 7-7 7" />
                            </svg>
                        </a>
                    )
                    : action && <strong>Currently unavailable</strong>}
            </div>
            <button
                className="favorite"
                aria-label={'Favorite ' + title}
                aria-pressed={favorites.saved.has(gameKey)}
                disabled={favorites.disabled}
                onClick={() => void favorites.toggle(gameKey)}
            >
                {favorites.saved.has(gameKey) ? '★' : '☆'}
            </button>
        </article>
    );
}
