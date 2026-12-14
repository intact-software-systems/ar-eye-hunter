import { useState } from 'react';

import { Thumbnail } from '../rules/rule-editor.tsx';
import { createObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { copyWorld, externalReferences, requiresLinks } from './copy-world.ts';
import type { LibraryActions } from './library-panel.tsx';
import { versionHistory, type LibraryVersion } from './library-version.ts';
import { PlacementReview } from './placement-review.tsx';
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
            <button
                onClick={() =>
                    void actions.save({
                        format: 1,
                        kind: 'Draft',
                        folder: 'My creations',
                        parent: '',
                        world: { ...entry.world, id: studio.nextId() }
                    })}
            >
                Keep as version
            </button>
        </article>
    );
}

export function UseCopy(
    { entry, actions, locked }: {
        entry: LibraryVersion | WorkingDraft;
        actions: Pick<LibraryActions, 'studio' | 'message' | 'close'>;
        locked: boolean;
    }
) {
    const [links, setLinks] = useState(new Map<string, string>());
    const { studio, close, message } = actions;
    const missing = externalReferences(entry.world);
    function useCopy(entry: LibraryVersion) {
        const result = copyWorld(entry.world, links, () => studio.nextId());
        if (!result.right) {
            message(result.left!);
            return;
        }
        if (entry.kind === 'Collection' || entry.kind === 'Creation' || entry.kind === 'Draft') {
            if (entry.kind === 'Collection') {
                studio.beginCollection(result.right.objects);
            }
            else {
                studio.beginCopy({ ...result.right.objects[0], libraryVersion: entry.id });
            }
            if (!studio.snapshot().pending) {
                message(studio.snapshot().notice);
                return;
            }
        }
        else {
            void studio.files.switchWorld(result.right);
        }
        close();
    }
    function link(id: string, value: string) {
        const next = new Map(links);
        for (const key of next.keys()) {
            if (key.startsWith(id + '/')) {
                next.delete(key);
            }
        }
        next.set(id, value);
        setLinks(next);
    }
    return (
        <>
            {missing.length > 0 && (
                <small>Choose object to reconnect each missing link. Linked actions stay disabled until then.</small>
            )}
            {missing.map((ref) => (
                <label key={ref}>
                    Choose {ref.includes('/') ? 'clip' : 'target'} · {ref}
                    <select value={links.get(ref) ?? ''} onChange={(event) => link(ref, event.target.value)}>
                        <option value="">Select…</option>
                        {targets(studio, ref, links).map((target) => (
                            <option key={target.id} value={target.id}>{target.name}</option>
                        ))}
                    </select>
                </label>
            ))}
            {(entry.kind === 'Draft' || entry.kind === 'Autosave') && studio.snapshot().mode !== 'Play' && (
                <button
                    disabled={locked || requiresLinks(entry.world, links)}
                    onClick={() => {
                        const issue = studio.openDraftCopy(entry, links);
                        if (issue) {
                            message(issue);
                        }
                        else {
                            close();
                        }
                    }}
                >
                    {entry.kind === 'Autosave' ? 'Edit autosaved copy' : 'Edit a copy'}
                </button>
            )}
            {entry.kind !== 'Autosave' && (
                <button
                    className="primary"
                    disabled={locked || requiresLinks(entry.world, links)}
                    onClick={() => useCopy(entry)}
                >
                    {entry.kind === 'Draft'
                        ? 'Place draft copy'
                        : entry.kind === 'Creation' || entry.kind === 'Collection'
                        ? 'Place a copy'
                        : 'Open a copy'}
                </button>
            )}
        </>
    );
}
function targets(studio: Studio, ref: string, links: Map<string, string>) {
    const objects = studio.snapshot().world.objects;
    if (!ref.includes('/')) {
        return objects;
    }
    return objects.find((item) => item.id === links.get(ref.split('/')[0]))?.parts?.filter((part) => part.clip) ?? [];
}
function download(entry: LibraryVersion) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(entry)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = entry.world.name + '.library.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
