import { useEffect, useState } from 'react';

import type { LibraryVersion } from '../../library/library-version.ts';
import { BeforeAfter, beforeChoices } from './before-after.tsx';
import {
    storyPages,
    type Postcard,
    type StoryChange
} from './device-album.ts';
import { GuestCopy } from './guest-copy.tsx';
import type { AlbumAction } from './photo-album.tsx';
import { usePostcardUrl } from './use-postcard-url.ts';

interface GalleryProps {
    readonly cards: readonly Postcard[];
    readonly busy: boolean;
    readonly dismiss: () => void;
    readonly versions?: readonly LibraryVersion[];
    readonly update: (change: AlbumAction) => Promise<boolean>;
}

export function Gallery(props: GalleryProps) {
    const { busy, update, dismiss } = props;
    const album = useAlbum(props);
    const { pair, choices, guest, pages, showGuest, card, compare, reading, url, turn, index, list, unit } = album;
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
    return (
        <>
            <PageNavigation busy={busy} index={index} count={list.length} unit={unit} turn={turn} />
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
            <StoryControls album={album} busy={busy} dismiss={dismiss} />
        </>
    );
}

function useAlbum({ cards, versions }: GalleryProps) {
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
    function turn(page: number) {
        play(false);
        select(page);
    }
    function toggle() {
        turn(reading ? cards.indexOf(card) : 0);
        read(!reading);
    }
    return {
        pair,
        choices,
        guest,
        pages,
        showGuest,
        card,
        compare,
        reading,
        url,
        turn,
        index,
        list,
        unit,
        toggle,
        play,
        playing,
        select
    };
}

interface NavigationProps {
    readonly busy: boolean;
    readonly index: number;
    readonly count: number;
    readonly unit: string;
    readonly turn: (page: number) => void;
}

function PageNavigation({ busy, index, count, unit, turn }: NavigationProps) {
    return (
        <div className="row">
            <button aria-label={'Previous ' + unit} disabled={busy || !index} onClick={() => turn(index - 1)}>
                Previous
            </button>
            <span>{index + 1} / {count}</span>
            <button
                aria-label={'Next ' + unit}
                disabled={busy || index + 1 === count}
                onClick={() => turn(index + 1)}
            >
                Next
            </button>
        </div>
    );
}

interface StoryProps extends Pick<GalleryProps, 'busy' | 'dismiss'> {
    readonly album: ReturnType<typeof useAlbum>;
}

function StoryControls({ album, busy, dismiss }: StoryProps) {
    const { reading, choices, compare, pages, index, select, play, playing, showGuest, toggle } = album;
    return (
        <>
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
