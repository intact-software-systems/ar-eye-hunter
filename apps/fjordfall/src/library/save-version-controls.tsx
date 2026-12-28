import { useState } from 'react';

import { createWorld } from '../world/fjord-world.ts';
import type { LibraryActions } from './collection/library-panel.tsx';
import type { LibraryVersion } from './library-version.ts';

interface SaveVersionProps {
    readonly actions: LibraryActions;
    readonly versions: readonly LibraryVersion[];
    readonly loadingDrafts: boolean;
}

export function SaveVersionControls({ actions, versions, loadingDrafts }: SaveVersionProps) {
    const [folder, setFolder] = useState('Favorites');
    const [name, setName] = useState('');
    const [description, describe] = useState('');
    const { studio } = actions;
    const { world, busy, status, mode, draftSource } = studio.snapshot();
    const selection = studio.selection;
    const locked = busy || status !== 'Saved' || loadingDrafts || !folder.trim();
    function save(kind: LibraryVersion['kind']) {
        const snapshot = (kind === 'Creation' || kind === 'Draft' || kind === 'Collection') && selection
            ? {
                ...createWorld(studio.nextId()),
                name: name.trim() || selection.name,
                ...(kind === 'Draft' && draftSource
                    ? { sketch: draftSource }
                    : {}),
                objects: kind === 'Collection'
                    ? world.objects.filter((item) => item.group === selection.group)
                    : [selection]
            }
            : world;
        void actions.save({ format: 1, kind, folder: folder.trim(), world: snapshot, parent: '', description });
    }
    return (
        <>
            {selection && (
                <label>
                    Library name<input
                        maxLength={48}
                        placeholder={selection.name}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                    />
                </label>
            )}
            <VersionMetadata
                versions={versions}
                folder={folder}
                setFolder={setFolder}
                description={description}
                describe={describe}
            />
            {loadingDrafts && status === 'Saved' && <small role="status">Checking autosaves…</small>}
            <div className="row">
                {selection && mode === 'Create' && (
                    <button disabled={locked} onClick={() => save('Draft')}>Save draft</button>
                )}
                {selection && <button disabled={locked} onClick={() => save('Creation')}>Save creation</button>}
                {selection?.group && mode === 'Build' && (
                    <button disabled={locked} onClick={() => save('Collection')}>Save collection</button>
                )}
                <button disabled={locked} onClick={() => save('World')}>Save world</button>
                {world.game && <button disabled={locked} onClick={() => save('Game')}>Save game template</button>}
            </div>
        </>
    );
}

interface VersionMetadataProps {
    readonly versions: readonly LibraryVersion[];
    readonly folder: string;
    readonly setFolder: (folder: string) => void;
    readonly description: string;
    readonly describe: (description: string) => void;
}
function VersionMetadata({ versions, folder, setFolder, description, describe }: VersionMetadataProps) {
    return (
        <>
            <label>
                Description<input
                    maxLength={240}
                    value={description}
                    onChange={(event) => describe(event.target.value)}
                />
            </label>
            <label>
                Save in folder<input
                    maxLength={40}
                    list="folders"
                    value={folder}
                    onChange={(event) => setFolder(event.target.value)}
                />
            </label>
            <datalist id="folders">
                {[...new Set(versions.map((entry) => entry.folder))].map((name) => <option key={name} value={name} />)}
            </datalist>
        </>
    );
}
