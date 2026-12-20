import { useState, type ReactNode } from 'react';

import { IdeaPicture } from '../drawing/idea-picture.tsx';
import { LibraryGift } from '../multiplayer/make-gift.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import { LandscapePreview } from '../terrain/landscape-preview.tsx';
import { createObject } from '../world/fjord-world.ts';
import { downloadJson } from './download-json.ts';
import type { LibraryActions } from './library-panel.tsx';
import { type LibraryVersion } from './library-version.ts';
import { PlacementReview } from './placement/placement-review.tsx';
import { UseCopy } from './placement/use-copy.tsx';
import { usePortrait } from './portrait-choice.ts';
import { Turntable } from './turntable.tsx';
import { versionHistory } from './version-history.ts';
import type { WorkingDraft } from './working-drafts.ts';

interface CardProps {
    readonly actions: LibraryActions;
    readonly compact: boolean;
}
interface LibraryCardProps extends CardProps {
    readonly head: LibraryVersion;
    readonly versions: LibraryVersion[];
}

function PortraitCard(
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

function versionLabel(entry: LibraryVersion, previous: LibraryVersion | undefined, latest: boolean) {
    const { world } = entry;
    const prior = previous?.world;
    const delta = world.objects.length - (prior?.objects.length ?? 0);
    const change = !prior
        ? entry.parent ? 'Earliest available' : 'First save'
        : world.name !== prior.name
        ? 'Renamed'
        : delta !== 0
        ? (delta > 0 ? '+' : '') + delta + (Math.abs(delta) === 1 ? ' object' : ' objects')
        : world.terrain?.landscape !== prior.terrain?.landscape
        ? 'New landscape'
        : world.terrain?.weather !== prior.terrain?.weather
        ? 'Weather changed'
        : entry.description || world.name;
    return (latest ? 'Latest · ' : '') + change;
}

function ThenAndNow({ entries, entry }: { readonly entries: LibraryVersion[]; readonly entry: LibraryVersion; }) {
    const first = entries[entries.length - 1];
    const drawing = first.kind === 'Draft' ? first.world.sketch : first.world.objects[0].sketch;
    return (
        <div role="group" aria-label="Then and now" className="then-and-now">
            <small>
                <IdeaPicture drawing={drawing} />
                {first.parent ? 'Earliest' : 'First drawing'}
            </small>
            <small>
                <Thumbnail item={entry.world.objects[0]} fit />Version {entries.length - entries.indexOf(entry)}
            </small>
            <small>
                <Thumbnail item={entries[0].world.objects[0]} fit />Latest
            </small>
        </div>
    );
}

export function LibraryCard({ head, versions, actions, compact }: LibraryCardProps) {
    const [selected, select] = useState(head.id);
    const entries = versionHistory(head, versions);
    const entry = entries.find((version) => version.id === selected) ?? head;
    const { studio, save } = actions;
    const { world, status, busy, mode, pending } = studio.snapshot();

    const locked = status !== 'Saved' || busy || !!pending || mode === 'Play';
    const fork = head.parent && versions.some((item) => item.parent === head.parent && item.id !== head.id);
    const next = computeNextWorld(head, studio);
    return (
        <PortraitCard entry={entry} compact={compact}>
            {fork && <span>Separate copy · {head.id.slice(0, 6)}</span>}
            {entries.length > 1 && (
                <>
                    <small>{entries.length} versions</small>
                    <select aria-label="Past version" value={entry.id} onChange={(event) => select(event.target.value)}>
                        {entries.map((version, index) => (
                            <option key={version.id} value={version.id}>
                                {entries.length - index} · {versionLabel(version, entries[index + 1], index === 0)}
                            </option>
                        ))}
                    </select>
                    {head !== entry && (head.kind === 'Draft' || head.kind === 'Creation') && (
                        <ThenAndNow entries={entries} entry={entry} />
                    )}
                    {head !== entry && (
                        <button onClick={() => void save({ ...entry, parent: head.id })}>Restore as new version</button>
                    )}
                </>
            )}
            <PlacementReview key={world.id} actions={actions} entries={entries} locked={locked} />
            <UseCopy key={entry.id + world.id} actions={actions} entry={entry} locked={locked} />
            {(entry.kind === 'Draft' || entry.kind === 'Creation') && entry.world.objects.length === 1 && (
                <LibraryGift key={entry.id} item={entry.world.objects[0]} />
            )}
            <button
                disabled={locked || !next || (head.kind === 'Game' && !world.game)}
                onClick={() => next && void save({ ...head, parent: head.id, world: next })}
            >
                Save next version
            </button>
            <button
                onClick={() =>
                    void save({
                        ...entry,
                        parent: '',
                        world: { ...entry.world, name: entry.world.name.slice(0, 42) + ' copy' }
                    })}
            >
                Duplicate in library
            </button>
            <button onClick={() => downloadJson(entry.world.name + '.library.json', JSON.stringify(entry))}>
                Export library file
            </button>
        </PortraitCard>
    );
}

function computeNextWorld(head: LibraryVersion, studio: LibraryActions['studio']) {
    const { world, mode, draftSource } = studio.snapshot();
    const selection = studio.selection;
    return head.kind === 'Collection'
        ? (selection?.group
            ? { ...head.world, objects: world.objects.filter((object) => object.group === selection.group) }
            : undefined)
        : head.kind === 'Draft'
        ? (selection && mode === 'Create' && draftSource
            ? { ...head.world, name: selection.name, sketch: draftSource, objects: [selection] }
            : undefined)
        : head.kind === 'Creation'
        ? (selection ? { ...head.world, name: selection.name, objects: [selection] } : undefined)
        : world;
}

export function WorkingDraftCard({ entry, actions, compact }: CardProps & { readonly entry: WorkingDraft; }) {
    const { mode } = actions.studio.snapshot();
    return (
        <PortraitCard entry={entry} compact={compact}>
            {mode === 'Play'
                ? <small>Return to editing to open a copy.</small>
                : <UseCopy entry={entry} actions={actions} locked={false} />}
            <LibraryGift item={entry.world.objects[0]} />
            <button onClick={() => void actions.save(entry)}>Keep as version</button>
        </PortraitCard>
    );
}
