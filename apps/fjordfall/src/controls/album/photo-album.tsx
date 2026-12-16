import {
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import { Either } from '@shared/resilience/Either.ts';

import { deviceAlbum, type Postcard } from './device-album.ts';
import './photo-album.css';

type AlbumAction = { readonly preview: HTMLCanvasElement | null; } | { readonly remove: string; } | 'open';

interface PhotoAlbumProps {
    readonly preview: RefObject<HTMLCanvasElement | null>;
    readonly disabled: boolean;
}

interface GalleryProps {
    readonly cards: readonly Postcard[];
    readonly busy: boolean;
    readonly remove: (id: string) => void;
}

export function PhotoAlbum({ preview, disabled }: PhotoAlbumProps) {
    const { cards, busy, message, close, update } = useDeviceAlbum();
    const gallery = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if ((cards || message) && !gallery.current?.open) {
            gallery.current?.showModal();
        }
    }, [cards, message]);
    return (
        <section className="photo-album" aria-label="My Fjordfall Album">
            <div className="row">
                <button disabled={busy || disabled} onClick={() => update({ preview: preview.current })}>
                    Save to album
                </button>
                <button disabled={busy} aria-haspopup="dialog" onClick={() => update('open')}>
                    My Fjordfall Album
                </button>
            </div>
            <small>Only in this browser. Anyone using this profile can see the album. No uploads.</small>
            <dialog
                ref={gallery}
                className="postcard-gallery"
                aria-label="My Fjordfall Album"
                onCancel={(event) => busy && event.preventDefault()}
                onClose={(event) => {
                    event.stopPropagation();
                    close();
                }}
            >
                <div className="row">
                    <button disabled={busy} onClick={() => gallery.current?.close()}>Back to editing</button>
                    <strong>My Fjordfall Album</strong>
                </div>
                {message && <p role="status">{message}</p>}
                {cards && (cards.length
                    ? <Gallery key={cards[0].id} cards={cards} busy={busy} remove={(id) => update({ remove: id })} />
                    : <p>No postcards yet.</p>)}
            </dialog>
        </section>
    );
}

function useDeviceAlbum() {
    const [cards, show] = useState<readonly Postcard[]>();
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    function close() {
        show(undefined);
        report('');
    }
    async function update(action: AlbumAction) {
        setBusy(true);
        report('');
        try {
            const result = await openOrEditAlbum(action);
            if (result.right) {
                show(result.right);
                if (action !== 'open') {
                    report('preview' in action ? 'Postcard saved on this device.' : 'Postcard deleted.');
                }
            }
            else {
                report(result.left ?? '');
            }
        }
        catch {
            report('Cannot save this frame.');
        }
        finally {
            setBusy(false);
        }
    }
    return { cards, busy, message, close, update };
}

async function openOrEditAlbum(action: AlbumAction) {
    if (action === 'open') {
        return deviceAlbum();
    }
    if ('remove' in action) {
        return deviceAlbum(action);
    }
    const { preview } = action;
    const png = preview ? await new Promise<Blob | null>((resolve) => preview.toBlob(resolve, 'image/png')) : null;
    return png ? deviceAlbum({ save: png }) : Either.ofLeft<string, readonly Postcard[]>('Cannot save this frame.');
}

function Gallery({ cards, busy, remove }: GalleryProps) {
    const [position, select] = useState(0);
    const index = Math.min(position, cards.length - 1);
    const card = cards[index];
    return (
        <>
            <div className="row">
                <button aria-label="Previous postcard" disabled={busy || !index} onClick={() => select(index - 1)}>
                    Previous
                </button>
                <span>{index + 1} / {cards.length}</span>
                <button
                    aria-label="Next postcard"
                    disabled={busy || index + 1 === cards.length}
                    onClick={() => select(index + 1)}
                >
                    Next
                </button>
            </div>
            <SavedPostcard key={card.id} card={card} busy={busy} remove={remove} />
        </>
    );
}

interface SavedPostcardProps {
    readonly card: Postcard;
    readonly busy: boolean;
    readonly remove: (id: string) => void;
}

function SavedPostcard({ card, busy, remove }: SavedPostcardProps) {
    const [url, setUrl] = useState<string>();
    const [confirm, setConfirm] = useState(false);
    useLayoutEffect(() => {
        const source = URL.createObjectURL(new Blob([card.png], { type: 'image/png' }));
        setUrl(source);
        return () => URL.revokeObjectURL(source);
    }, [card]);
    return (
        <>
            <img src={url} alt="Saved postcard" />
            <div className="row">
                <a href={url} download="Fjordfall.png">Download PNG</a>
                {confirm && <button disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>}
                <button disabled={busy} onClick={() => confirm ? remove(card.id) : setConfirm(true)}>
                    {confirm ? 'Confirm delete' : 'Delete postcard'}
                </button>
            </div>
        </>
    );
}
