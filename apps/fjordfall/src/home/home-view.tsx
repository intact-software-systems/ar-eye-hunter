import { rallar } from '@shared-web/browser/rallar.ts';
import { Images, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { deviceAlbum, type Postcard } from '../controls/album/device-album.ts';
import { usePostcardUrl } from '../controls/album/use-postcard-url.ts';
import { targetLabel } from '../rules/rule-sentence.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';

interface Choice {
    readonly landmark: string | null;
    readonly portrait: string | null;
}

interface HomeView {
    readonly landmark?: WorldObject;
    readonly portrait?: Postcard;
    readonly unreadPortrait?: string;
}

function openChoices() {
    return rallar.data.open<Choice>('views', {
        dbName: 'fjordfall-home-views',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}

// Only keep references in the local preference. Resolve against the current save and album each visit.
async function readChoices(worlds: readonly FjordWorld[]) {
    const store = await openChoices();
    const choices = new Map<string, Choice>();
    try {
        for (const world of worlds) {
            const choice = await store.get('world:' + world.id);
            if (choice) {
                choices.set(world.id, choice);
            }
        }
    }
    finally {
        await store.close();
    }
    const photos = Array.from(choices.values()).some((choice) => choice.portrait);
    const cards = photos ? (await deviceAlbum()).right : [];
    const views = new Map<string, HomeView>();
    for (const world of worlds) {
        const choice = choices.get(world.id);
        views.set(world.id, {
            landmark: world.objects.find((item) => item.id === choice?.landmark),
            portrait: cards?.find((card) => card.id === choice?.portrait),
            unreadPortrait: cards ? undefined : choice?.portrait ?? undefined
        });
    }
    return views;
}

export function useHomeViews(worlds: readonly FjordWorld[]) {
    const [views, update] = useState<ReadonlyMap<string, HomeView>>();
    const [failed, fail] = useState(false);
    useEffect(() => {
        if (!worlds.length) {
            return;
        }
        let active = true;
        void readChoices(worlds.slice(0, 3)).then((saved) => {
            if (active) {
                update(saved);
                fail(false);
            }
        }).catch(() => {
            if (active) {
                fail(true);
            }
        });
        return () => {
            active = false;
        };
    }, [worlds]);
    async function save(world: string, view: HomeView) {
        const store = await openChoices();
        try {
            await store.set('world:' + world, {
                landmark: view.landmark?.id ?? null,
                portrait: view.portrait?.id ?? null
            });
        }
        finally {
            await store.close();
        }
        update((current) => new Map(current).set(world, view));
    }
    return { views, save, failed };
}

export function Portrait({ card }: { card: Postcard; }) {
    const url = usePostcardUrl(card);
    return <img className="home-portrait" src={url} alt="Home portrait" />;
}

interface ViewButtonProps {
    readonly world: FjordWorld;
    readonly name: string;
    readonly home: ReturnType<typeof useHomeViews>;
}

export function HomeViewButton({ world, name, home }: ViewButtonProps) {
    const [editing, edit] = useState(false);
    return (
        <>
            <button
                disabled={!home.views && !home.failed}
                aria-label="My view of home"
                title="My view of home"
                aria-haspopup="dialog"
                onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    edit(true);
                }}
            >
                <Images />Cover
            </button>
            {editing && <ViewEditor {...{ world, name, home }} close={() => edit(false)} />}
        </>
    );
}

function ViewEditor({ world, name, home, close }: ViewButtonProps & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [saved] = useState(home.views?.get(world.id));
    const [landmark, mark] = useState(saved?.landmark);
    const [portrait, pick] = useState(saved?.portrait);
    const [cards, show] = useState<readonly Postcard[]>();
    const [message, report] = useState('');
    const [busy, wait] = useState(false);
    useEffect(() => {
        dialog.current?.showModal();
        let active = true;
        void deviceAlbum().then((album) => {
            if (active) {
                show(album.right);
                pick(album.right?.find((card) => card.id === (saved?.portrait?.id ?? saved?.unreadPortrait)));
                report(album.left ?? '');
            }
        });
        return () => {
            active = false;
        };
    }, [saved]);
    async function apply() {
        wait(true);
        try {
            await home.save(world.id, { landmark, portrait });
            dialog.current?.close();
        }
        catch {
            report('Could not save this view. Check device storage.');
            wait(false);
        }
    }
    return (
        <dialog
            className="home-view"
            ref={dialog}
            aria-label="My view of home"
            onClose={close}
            onCancel={(event) => busy && event.preventDefault()}
        >
            <div className="row">
                <strong>My view of home</strong>
                <button aria-label="Close" disabled={busy} onClick={() => dialog.current?.close()}>
                    <X />
                </button>
            </div>
            <CoverChoices {...{ name, world, cards, landmark, mark, portrait, pick, message, busy }} />
            {home.failed && <p role="alert">Cannot open home views. Check device storage.</p>}
            <button className="primary" disabled={!cards || busy || home.failed} onClick={apply}>
                Use on Continue
            </button>
        </dialog>
    );
}

interface CoverChoicesProps {
    readonly world: FjordWorld;
    readonly name: string;
    readonly busy: boolean;
    readonly message: string;
    readonly cards: readonly Postcard[] | undefined;
    readonly landmark: WorldObject | undefined;
    readonly mark: (item: WorldObject | undefined) => void;
    readonly portrait: Postcard | undefined;
    readonly pick: (card: Postcard | undefined) => void;
}

function CoverChoices({ name, world, cards, landmark, mark, portrait, pick, message, busy }: CoverChoicesProps) {
    return (
        <div className="cover-choices" inert={busy}>
            <p>{name} · Only on this device</p>
            <small>Continue shows your work first. This cover identifies the world.</small>
            <strong>Landmark</strong>
            <div className="view-options">
                <button aria-pressed={!landmark} onClick={() => mark(undefined)}>Automatic</button>
                {world.objects.map((item) => (
                    <button
                        key={item.id}
                        aria-pressed={landmark?.id === item.id}
                        onClick={() => mark(item)}
                    >
                        <Thumbnail item={item} fit />
                        {targetLabel(item.id, item, world.objects)}
                    </button>
                ))}
            </div>
            {!world.objects.length && <small>Place a drawing here to make it your landmark.</small>}
            <strong>Portrait</strong>
            <div className="view-options">
                <button aria-pressed={!portrait} onClick={() => pick(undefined)}>Use landmark</button>
                {cards?.map((card, index) => (
                    <button
                        key={card.id}
                        aria-pressed={portrait === card}
                        aria-label={'Postcard ' + (index + 1)}
                        aria-description={card.page?.caption || undefined}
                        onClick={() => pick(card)}
                    >
                        <Portrait card={card} />
                    </button>
                ))}
            </div>
            {!cards?.length && !message && (
                <small>
                    {cards ? 'Play → ☰ → Photo mode → Save to album to choose a postcard.' : 'Opening album…'}
                </small>
            )}
            {message && <p role="alert">{message}</p>}
        </div>
    );
}
