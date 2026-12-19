import { useState } from 'react';

import { deviceAlbum, storyPages, type Postcard } from './device-album.ts';
import { usePostcardUrl } from './use-postcard-url.ts';

function pictureData(png: ArrayBuffer) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([png], { type: 'image/png' }));
    });
}

async function download(cards: ReturnType<typeof storyPages>) {
    const current = await deviceAlbum();
    if (!current.right) {
        return current.left;
    }
    const pages = storyPages(current.right);
    const parts = [`<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>My Fjordfall story</title>
<style>body{margin:0;background:#102532;color:white;font:1.3rem system-ui;text-align:center}
figure{margin:1rem auto 3rem;max-width:48rem}img{max-width:100%;max-height:78vh}
figcaption{white-space:pre-wrap;overflow-wrap:anywhere;padding:1rem}</style><body>`];
    for (const card of cards) {
        const page = pages[card.page.order];
        if (page?.id !== card.id || page.page.caption !== card.page.caption) {
            return 'Story changed. Reopen the album to choose again.';
        }
        const caption = page.page.caption.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
        const image = await pictureData(page.png);
        parts.push('<figure><img alt="Postcard" src="' + image + '"><figcaption>' + caption + '</figcaption></figure>');
    }
    parts.push('</body></html>');
    const link = document.createElement('a');
    link.download = 'Fjordfall-story.html';
    link.href = URL.createObjectURL(new Blob(parts, { type: 'text/html' }));
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

interface GuestProps {
    readonly pages: ReturnType<typeof storyPages>;
    readonly back: () => void;
}

export function GuestCopy({ pages, back }: GuestProps) {
    const [selected, choose] = useState<string[]>([]);
    const [busy, wait] = useState(false);
    const [message, report] = useState('');
    async function save() {
        wait(true);
        try {
            report(await download(pages.filter((page) => selected.includes(page.id))) ?? 'Copy prepared.');
        }
        catch {
            report('Could not make this copy.');
        }
        finally {
            wait(false);
        }
    }
    return (
        <section className="guest-copy">
            <strong>Guest copy</strong>
            <p>
                Choose pictures and captions for an offline file. Saved copies stay the same if you edit or delete
                pages.
            </p>
            {pages.map((card) => (
                <label key={card.id}>
                    <input
                        type="checkbox"
                        aria-label={'Include page ' + (card.page.order + 1)}
                        aria-description={card.page.caption || undefined}
                        checked={selected.includes(card.id)}
                        disabled={busy}
                        onChange={(event) =>
                            choose(
                                event.target.checked
                                    ? [...selected, card.id]
                                    : selected.filter((id) => id !== card.id)
                            )}
                    />
                    <Thumbnail card={card} />
                    <span>{card.page.caption || 'Page ' + (card.page.order + 1)}</span>
                </label>
            ))}
            <div className="row">
                <button disabled={busy} onClick={back}>Back to story</button>
                <button className="primary" disabled={busy || !selected.length} onClick={save}>
                    Download {selected.length} {selected.length === 1 ? 'page' : 'pages'}
                </button>
            </div>
            {message && <p role="status">{message}</p>}
        </section>
    );
}

function Thumbnail({ card }: { readonly card: Postcard; }) {
    return <img src={usePostcardUrl(card)} alt="" />;
}
