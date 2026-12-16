import { rallar } from '@shared-web/browser/rallar.ts';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { favouriteWorldIds } from './world-favourites.ts';

async function worldStars(change?: { id: string; saved: boolean; }) {
    const store = await rallar.data.open<boolean>('favourites', {
        dbName: 'fjordfall-world-favourites',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'eager',
        sync: false
    });
    try {
        if (change) {
            await store.set('world:' + change.id, change.saved);
        }
        return favouriteWorldIds(await store.getEntries());
    }
    finally {
        await store.close();
    }
}

interface Favourites {
    readonly ids: ReadonlySet<string>;
    readonly busy: boolean;
    readonly temporary: boolean;
    readonly toggle: (id: string) => void;
}
const Context = createContext<Favourites | null>(null);
export function useFavouriteWorlds() {
    const value = useContext(Context);
    if (!value) {
        throw Error('Missing world favourites');
    }
    return value;
}

export function FavouriteWorlds({ children }: { children: ReactNode; }) {
    const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
    const [busy, wait] = useState(true);
    const [temporary, sessionOnly] = useState(false);
    useEffect(() => {
        let current = true;
        void worldStars().then((saved) => {
            if (current) {
                setIds(saved);
            }
        }).catch(() => {
            if (current) {
                sessionOnly(true);
            }
        }).finally(() => {
            if (current) {
                wait(false);
            }
        });
        return () => {
            current = false;
        };
    }, []);
    async function toggle(id: string) {
        if (busy) {
            return;
        }
        const saved = !ids.has(id);
        if (!temporary) {
            wait(true);
            try {
                setIds(await worldStars({ id, saved }));
                return;
            }
            catch {
                sessionOnly(true);
            }
            finally {
                wait(false);
            }
        }
        const next = new Set(ids);
        if (saved) {
            next.add(id);
        }
        else {
            next.delete(id);
        }
        setIds(next);
    }
    return <Context.Provider value={{ ids, busy, temporary, toggle }}>{children}</Context.Provider>;
}

interface StarProps {
    readonly id: string;
    readonly label: string;
    readonly returnFocus?: React.RefObject<HTMLButtonElement | null>;
}
export function WorldStar({ id, label, returnFocus }: StarProps) {
    const { ids, busy, toggle } = useFavouriteWorlds();
    const saved = ids.has(id);
    return (
        <button
            className="world-star"
            aria-disabled={busy}
            aria-label={'Favourite ' + label}
            aria-pressed={saved}
            title={saved ? 'Remove from favourite worlds' : 'Add to favourite worlds'}
            onClick={() => {
                if (busy) {
                    return;
                }
                if (saved) {
                    returnFocus?.current?.focus();
                }
                toggle(id);
            }}
        >
            {saved ? '★' : '☆'}
        </button>
    );
}

export function FavouriteNotice() {
    const { temporary } = useFavouriteWorlds();
    return temporary ? <small role="status">World favourites are temporary on this device.</small> : null;
}
