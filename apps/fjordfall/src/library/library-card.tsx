import { useState } from 'react';

import { Thumbnail } from '../rules/target-picker.tsx';
import { createObject } from '../world/fjord-world.ts';
import type { LibraryActions } from './library-panel.tsx';
import { type LibraryVersion } from './library-version.ts';
import { PlacementReview } from './placement/placement-review.tsx';
import { UseCopy } from './placement/use-copy.tsx';
import { versionHistory } from './version-history.ts';
import type { WorkingDraft } from './working-drafts.ts';

export function Preview({ entry }: { entry: LibraryVersion; }) {
    const { world, kind } = entry;
    const item = world.objects[0] ?? createObject(world, 'preview', { x: 0, z: 0 });
    return (
        <div className="row">
            <Thumbnail item={item} />
            <strong>{world.name}</strong>
            {kind === 'Collection' &&
                world.objects.slice(1, 5).map((member) => <Thumbnail key={member.id} item={member} />)}
            {entry.description && <span>{entry.description}</span>}
            <small>
                {kind}
                {kind !== 'Creation' &&
                    (world.objects.length === 1 ? ' · 1 object' : ' · ' + world.objects.length + ' objects')}
            </small>
        </div>
    );
}

export function LibraryCard(
    { head, versions, actions }: { head: LibraryVersion; versions: LibraryVersion[]; actions: LibraryActions; }
) {
    const [selected, select] = useState(head.id);
    const entries = versionHistory(head, versions);
    const entry = entries.find((version) => version.id === selected) ?? head;
    const { studio, save } = actions;
    const { world, status, busy } = studio.snapshot();
    const selection = studio.selection;
    const locked = status !== 'Saved' || busy || !!studio.snapshot().pending || studio.snapshot().mode === 'Play';
    const fork = head.parent && versions.some((item) => item.parent === head.parent && item.id !== head.id);
    const next = head.kind === 'Collection'
        ? (selection?.group
            ? { ...head.world, objects: world.objects.filter((object) => object.group === selection.group) }
            : undefined)
        : head.kind === 'Draft'
        ? (selection && studio.snapshot().mode === 'Create' && studio.snapshot().draftSource
            ? { ...head.world, name: selection.name, sketch: studio.snapshot().draftSource!, objects: [selection] }
            : undefined)
        : head.kind === 'Creation'
        ? (selection ? { ...head.world, name: selection.name, objects: [selection] } : undefined)
        : world;
    return (
        <article>
            <Preview entry={entry} />
            {fork && <span>Separate copy · {head.id.slice(0, 6)}</span>}
            {entries.length > 1 && (
                <>
                    <small>{entries.length} versions</small>
                    <select aria-label="Past version" value={entry.id} onChange={(event) => select(event.target.value)}>
                        {entries.map((version, index) => (
                            <option key={version.id} value={version.id}>
                                {entries.length - index} · {version.world.name}
                            </option>
                        ))}
                    </select>
                    {head !== entry && (
                        <button onClick={() => void save({ ...entry, parent: head.id })}>Restore as new version</button>
                    )}
                </>
            )}
            <PlacementReview key={world.id} actions={actions} entries={entries} locked={locked} />
            <UseCopy key={entry.id + world.id} actions={actions} entry={entry} locked={locked} />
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
            <button onClick={() => download(entry)}>Export library file</button>
        </article>
    );
}

export function WorkingDraftCard({ entry, actions }: { entry: WorkingDraft; actions: LibraryActions; }) {
    const { studio } = actions;
    const { mode } = studio.snapshot();
    return (
        <article>
            <div className="row">
                <Thumbnail item={entry.world.objects[0]} />
                <strong>{entry.world.name}</strong>
                <small>Autosaved · {entry.origin}</small>
            </div>
            {mode === 'Play'
                ? <small>Return to editing to open a copy.</small>
                : <UseCopy entry={entry} actions={actions} locked={false} />}
            <button onClick={() => void actions.save(entry)}>Keep as version</button>
        </article>
    );
}

function download(entry: LibraryVersion) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(entry)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = entry.world.name + '.library.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
