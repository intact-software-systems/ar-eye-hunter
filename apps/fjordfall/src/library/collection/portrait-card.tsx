import { useState, type ReactNode } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import { LandscapePreview } from '../../terrain/landscape-preview.tsx';
import { createObject } from '../../world/fjord-world.ts';
import { usePortrait } from '../gallery/portrait-choice.ts';
import { Turntable } from '../gallery/turntable.tsx';
import type { LibraryVersion } from '../library-version.ts';
import type { WorkingDraft } from '../working-drafts.ts';
import type { LibraryActions } from './library-panel.tsx';

export interface CardProps {
    readonly actions: LibraryActions;
    readonly compact: boolean;
}

export function PortraitCard(
    { entry, compact, children }: {
        readonly entry: LibraryVersion | WorkingDraft;
        readonly compact: boolean;
        readonly children: ReactNode;
    }
) {
    const [open, setOpen] = useState(false);
    const id = (entry.kind === 'Creation' || entry.kind === 'Draft') && entry.world.objects.length === 1
        ? entry.id
        : undefined;
    const library = usePortrait(id);
    const preview = <Preview entry={entry} image={library.portrait?.image} />;
    return (
        <article className={compact && !open ? 'folded' : ''}>
            {compact
                ? (
                    <button
                        className="library-toggle"
                        aria-expanded={open}
                        onClick={(event) => {
                            const button = event.currentTarget;
                            setOpen(!open);
                            requestAnimationFrame(() => button.scrollIntoView({ block: open ? 'nearest' : 'start' }));
                        }}
                    >
                        {preview}
                        <small>{open ? 'Hide actions' : 'Show actions'}</small>
                    </button>
                )
                : preview}
            {(!compact || open) && id && <Turntable key={id} item={entry.world.objects[0]} library={library} />}
            {(!compact || open) && children}
        </article>
    );
}

export function Preview({ entry, image }: { readonly image?: string; readonly entry: LibraryVersion | WorkingDraft; }) {
    const { world, kind } = entry;
    const item = world.objects[0] ?? createObject(world, 'preview', { x: 0, z: 0 });
    return (
        <span className="library-preview">
            <span className="library-portrait" role="img" aria-label={world.name}>
                {world.terrain && (kind === 'World' || kind === 'Game')
                    ? <LandscapePreview terrain={world.terrain} />
                    : image
                    ? <img src={image} alt="Saved portrait" />
                    : <Thumbnail item={item} fit />}
                {kind === 'Collection' &&
                    world.objects.slice(1, 5).map((member) => <Thumbnail key={member.id} item={member} fit />)}
            </span>
            <span>
                <strong>{world.name}</strong>
                <small>
                    {entry.kind === 'Autosave' ? 'Autosaved · ' + entry.origin : kind}
                    {kind !== 'Creation' && kind !== 'Autosave' &&
                        (world.objects.length === 1 ? ' · 1 object' : ' · ' + world.objects.length + ' objects')}
                </small>
            </span>
            {entry.kind !== 'Autosave' && entry.description && <span>{entry.description}</span>}
        </span>
    );
}
