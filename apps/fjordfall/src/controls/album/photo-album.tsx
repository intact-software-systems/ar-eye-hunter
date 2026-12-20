import { Camera, Images } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

import { Either } from '@shared/resilience/Either.ts';

import type { LibraryVersion } from '../../library/library-version.ts';
import { BeforeAfter, beforeChoices } from './before-after.tsx';
import { deviceAlbum, storyPages, type AlbumEdit, type Postcard, type StoryChange } from './device-album.ts';
import { GuestCopy } from './guest-copy.tsx';
import { usePostcardUrl } from './use-postcard-url.ts';
import './photo-album.css';

type AlbumAction =
    | { readonly preview: () => HTMLCanvasElement | null; }
    | AlbumEdit
    | 'open';

type PhotoAlbumProps = {
    readonly preview: RefObject<HTMLCanvasElement | null>;
    readonly disabled: boolean;
} | { readonly postcard: RefObject<(() => HTMLCanvasElement | null) | null>; };

interface GalleryProps {
    readonly cards: readonly Postcard[];
    readonly busy: boolean;
    readonly dismiss: () => void;
    readonly versions?: readonly LibraryVersion[];
    readonly update: (change: AlbumAction) => Promise<boolean>;
}

export function PhotoAlbum(props: PhotoAlbumProps) {
    const album = useDeviceAlbum();
    const { busy, update } = album;
    const compact = 'postcard' in props;
    const preview = () => compact ? props.postcard.current?.() ?? null : props.preview.current;
    return (
        <section className="photo-album" aria-label="My Fjordfall Album">
            <div className="row">
                <button
                    aria-label="Save to album"
                    disabled={busy || (!compact && props.disabled)}
                    onClick={() => update({ preview })}
                >
                    {compact
                        ? (
                            <>
                                <Camera size={18} /> Save
                            </>
                        )
                        : 'Save to album'}
                </button>
                <button
                    aria-label="My Fjordfall Album"
                    disabled={busy}
                    aria-haspopup="dialog"
                    onClick={() => update('open')}
                >
                    {compact
                        ? (
                            <>
                                <Images size={18} /> Album
                            </>
                        )
                        : 'My Fjordfall Album'}
                </button>
            </div>
            {!compact && <small>{privacy}</small>}
            <AlbumDialog album={album} showPrivacy={compact} />
        </section>
    );
}

const privacy =
    'Only in this browser. Anyone using this profile can see the album. No uploads. Up to 8 postcards or 24 MiB.';

export function LibraryPostcards({ play, versions }: Pick<AlbumDialogProps, 'play' | 'versions'>) {
    const album = useDeviceAlbum();
    const opener = useRef<HTMLButtonElement>(null);
    return (
        <section className="photo-album">
            <button ref={opener} disabled={album.busy} aria-haspopup="dialog" onClick={() => album.update('open')}>
                <Images /> Postcards
            </button>
            <AlbumDialog album={album} showPrivacy library={opener} versions={versions} play={play} />
        </section>
    );
}

interface AlbumDialogProps {
    readonly album: ReturnType<typeof useDeviceAlbum>;
    readonly showPrivacy: boolean;
    readonly library?: RefObject<HTMLButtonElement | null>;
    readonly versions?: readonly LibraryVersion[];
    readonly play?: () => void;
}

function AlbumDialog({ album, showPrivacy, library, play, versions }: AlbumDialogProps) {
    const { cards, busy, message, close, update, dismiss } = album;
    const gallery = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if ((cards || message) && !gallery.current?.open) {
            gallery.current?.showModal();
        }
    }, [cards, message]);
    return (
        <dialog
            ref={gallery}
            className="postcard-gallery"
            aria-label="My Fjordfall Album"
            onCancel={(event) => busy && event.preventDefault()}
            onClose={(event) => {
                event.stopPropagation();
                library?.current?.focus();
                close();
            }}
        >
            <div className="row">
                <button disabled={busy} onClick={() => gallery.current?.close()}>
                    {library ? 'Back to library' : 'Back to editing'}
                </button>
                <strong>My Fjordfall Album</strong>
            </div>
            {message && <p role="status">{message}</p>}
            {showPrivacy && <small>{privacy}</small>}
            {cards && (cards.length
                ? (
                    <Gallery
                        versions={versions}
                        key={cards[0].id}
                        cards={cards}
                        busy={busy}
                        dismiss={dismiss}
                        update={update}
                    />
                )
                : (
                    <>
                        <p>No postcards yet.</p>
                        {library && <p>In Play, open the menu → Photo mode → Save to album.</p>}
                    </>
                ))}
            {play && cards && (
                <button
                    disabled={busy}
                    onClick={() => {
                        gallery.current?.close();
                        play();
                    }}
                >
                    {cards.length ? 'Play current world' : 'Open Play'}
                </button>
            )}
        </dialog>
    );
}

function useDeviceAlbum() {
    const [cards, show] = useState<readonly Postcard[]>();
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    function dismiss() {
        report('');
    }
    function close() {
        show(undefined);
        dismiss();
    }
    async function update(action: AlbumAction) {
        setBusy(true);
        dismiss();
        try {
            const result = await openOrEditAlbum(action);
            if (result.right) {
                show(result.right);
                if (action !== 'open') {
                    report(
                        'action' in action
                            ? 'Story saved.'
                            : 'preview' in action
                            ? 'Postcard saved on this device.'
                            : 'Postcard deleted.'
                    );
                }
                return true;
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
        return false;
    }
    return { cards, busy, message, close, update, dismiss };
}

async function openOrEditAlbum(action: AlbumAction) {
    if (action === 'open') {
        return deviceAlbum();
    }
    if ('remove' in action || 'action' in action) {
        return deviceAlbum(action);
    }
    const preview = action.preview();
    const png = preview ? await new Promise<Blob | null>((resolve) => preview.toBlob(resolve, 'image/png')) : null;
    return png ? deviceAlbum({ save: png }) : Either.ofLeft<string, readonly Postcard[]>('Cannot save this frame.');
}

function Gallery({ versions, cards, busy, dismiss, update }: GalleryProps) {
    const [position, select] = useState(0);
    const [pair, compare] = useState(false);
    const [reading, read] = useState(false);
    const [playing, play] = useState(false);
    const [guest, showGuest] = useState(false);
    const pages = storyPages(cards);
    const list = reading ? pages : cards;
    const index = Math.min(position, list.length - 1);
    const card = list[index];
    const url = usePostcardUrl(card);
    const unit = reading ? 'page' : 'postcard';
    const choices = versions ? beforeChoices(cards, card, versions) : [];
    useEffect(() => {
        if (!playing) {
            return;
        }
        const timer = window.setTimeout(() => {
            select(index + 1);
            if (index + 2 >= pages.length) {
                play(false);
            }
        }, 3000);
        return () => window.clearTimeout(timer);
    }, [playing, index, pages.length]);
    if (pair && choices.length) {
        return (
            <BeforeAfter
                choices={choices}
                card={card}
                busy={busy}
                cancel={() => compare(false)}
                save={(canvas) => void update({ preview: () => canvas })}
            />
        );
    }
    if (guest) {
        return <GuestCopy pages={pages} back={() => showGuest(false)} />;
    }
    function turn(page: number) {
        play(false);
        select(page);
    }
    function toggle() {
        turn(reading ? cards.indexOf(card) : 0);
        read(!reading);
    }
    return (
        <>
            <div className="row">
                <button aria-label={'Previous ' + unit} disabled={busy || !index} onClick={() => turn(index - 1)}>
                    Previous
                </button>
                <span>{index + 1} / {list.length}</span>
                <button
                    aria-label={'Next ' + unit}
                    disabled={busy || index + 1 === list.length}
                    onClick={() => turn(index + 1)}
                >
                    Next
                </button>
            </div>
            <img src={url} alt="Saved postcard" />
            {reading
                ? <p className="story-caption">{card.page?.caption}</p>
                : (
                    <PageTools
                        url={url}
                        key={card.id}
                        card={card}
                        count={pages.length}
                        busy={busy}
                        dismiss={dismiss}
                        update={update}
                    />
                )}
            {!reading && choices.length > 0 && (
                <button
                    disabled={busy}
                    onClick={() => {
                        dismiss();
                        compare(true);
                    }}
                >
                    Before and after
                </button>
            )}
            {reading && pages.length > 1 && (
                <button
                    onClick={() => {
                        if (index === pages.length - 1) {
                            select(0);
                        }
                        play(!playing);
                    }}
                >
                    {playing ? 'Pause story' : 'Play story'}
                </button>
            )}
            {reading && (
                <button
                    onClick={() => {
                        dismiss();
                        play(false);
                        showGuest(true);
                    }}
                >
                    Guest copy
                </button>
            )}
            {!!pages.length && (
                <button disabled={busy} onClick={toggle}>{reading ? 'Back to postcards' : 'Read story'}</button>
            )}
        </>
    );
}

interface PageToolsProps extends Omit<GalleryProps, 'cards'> {
    readonly card: Postcard;
    readonly count: number;
    readonly url?: string;
}

function PageTools({ url, card, busy, count, dismiss, update }: PageToolsProps) {
    const [mode, show] = useState<'View' | 'Delete' | 'Edit'>('View');
    const { id, page } = card;
    async function change(action: StoryChange['action']) {
        if (await update({ id, expected: page, action })) {
            show('View');
        }
    }
    if (mode === 'Edit') {
        return <PageEditor page={page} count={count} busy={busy} change={change} cancel={() => show('View')} />;
    }
    const confirm = mode === 'Delete';
    return (
        <>
            {confirm && <p role="alert">Delete this postcard?</p>}
            <div className="row">
                <a href={url} download="Fjordfall.png">Download PNG</a>
                {confirm && <button disabled={busy} onClick={() => show('View')}>Cancel</button>}
                <button
                    disabled={busy}
                    onClick={() => {
                        if (confirm) {
                            void update({ remove: id, expected: page });
                        }
                        else {
                            dismiss();
                            show('Delete');
                        }
                    }}
                >
                    {confirm ? 'Confirm delete' : 'Delete postcard'}
                </button>
            </div>
            {confirm && page && <small>This also removes the story page.</small>}
            <button disabled={busy} onClick={() => show('Edit')}>
                {page ? 'Edit page' : 'Add to story'}
            </button>
        </>
    );
}

interface PageEditorProps {
    readonly page: Postcard['page'];
    readonly count: number;
    readonly busy: boolean;
    readonly change: (action: StoryChange['action']) => Promise<void>;
    readonly cancel: () => void;
}

function PageEditor({ page, count, busy, change, cancel }: PageEditorProps) {
    const [caption, write] = useState(page?.caption ?? '');
    return (
        <div className="story-editor">
            <label>
                Page caption<input
                    maxLength={100}
                    disabled={busy}
                    value={caption}
                    onChange={(event) => write(event.target.value)}
                />
            </label>
            <div className="row">
                <button className="primary" disabled={busy} onClick={() => void change({ caption })}>
                    Save page
                </button>
                <button disabled={busy} onClick={cancel}>Cancel</button>
            </div>
            {page && (
                <div className="row">
                    <button
                        disabled={busy || !page.order || caption !== page.caption}
                        onClick={() => void change('Earlier')}
                    >
                        Earlier
                    </button>
                    <button
                        disabled={busy || page.order === count - 1 || caption !== page.caption}
                        onClick={() => void change('Later')}
                    >
                        Later
                    </button>
                    <button disabled={busy} onClick={() => void change('Remove')}>Remove page</button>
                </div>
            )}
        </div>
    );
}
