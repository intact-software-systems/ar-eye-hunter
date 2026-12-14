import { BookOpen } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { RecipeLibrary } from '../abilities/recipe-library.tsx';
import { FinishLibrary, PatternLibrary } from '../materials/pattern-library.tsx';

import type { Either } from '@shared/resilience/Either.ts';

import { createWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { LibraryAccount } from './library-account.tsx';
import { LibraryBackup } from './library-backup-panel.tsx';
import { LibraryCard } from './library-card.tsx';
import { versionHeads, type LibraryVersion } from './library-version.ts';
import './library.css';

interface LibraryProps {
    readonly expanded?: boolean;
    readonly studio: Studio;
    readonly close: () => void;
    readonly children: ReactNode;
}
export interface LibraryActions {
    readonly studio: Studio;
    readonly close: () => void;
    readonly save: (draft: Omit<LibraryVersion, 'id'>) => Promise<void>;
    readonly message: (notice: string) => void;
}

export function LibraryPanel({ studio, close, children, expanded }: LibraryProps) {
    const [versions, setVersions] = useState<LibraryVersion[]>([]);
    const [notice, message] = useState('');
    const [account, setAccount] = useState(false);
    const [busy, setBusy] = useState(true);
    const revision = studio.files.libraryRevision;
    useEffect(() => {
        let active = true;
        void studio.files.readVersions().then((result) => {
            if (active) {
                result.fold(message, setVersions);
                setBusy(false);
            }
        });
        return () => {
            active = false;
        };
    }, [studio, revision]);
    async function change(work: Promise<Either<string, LibraryVersion[]>>, success = '') {
        setBusy(true);
        message('');
        const result = await work;
        result.fold(message, (entries) => {
            setVersions(entries);
            message(success);
        });
        setBusy(false);
    }
    const actions = {
        studio,
        close,
        message,
        save: (draft: Omit<LibraryVersion, 'id'>) => change(studio.files.saveVersion(draft))
    };
    return (
        <>
            {!account && children}
            <details className="library" open={expanded}>
                <summary>
                    <BookOpen />My library
                </summary>
                <p>Versions stay in this browser. Open a copy to try changes.</p>
                <fieldset disabled={busy}>
                    <LibraryBackup
                        studio={studio}
                        empty={!versions.length}
                        clearNotice={() => message('')}
                        restore={(preview, choice, success) =>
                            void change(studio.files.restoreVersions(preview, choice), success)}
                    />
                    {notice && <p role="alert">{notice}</p>}
                    <PatternLibrary />
                    <FinishLibrary />
                    <RecipeLibrary />
                    <SaveControls
                        actions={actions}
                        versions={versions}
                        importFile={(file) => change(studio.files.importVersion(file))}
                    />
                    <LibraryAccount versions={versions} actions={actions} setAccount={setAccount} />
                    <FolderList versions={versions} actions={actions} />
                </fieldset>
            </details>
        </>
    );
}

function SaveControls(
    { actions, versions, importFile }: {
        actions: LibraryActions;
        versions: LibraryVersion[];
        importFile: (file: File) => void;
    }
) {
    const [folder, setFolder] = useState('Favorites');
    const [name, setName] = useState('');
    const [description, describe] = useState('');
    const { studio } = actions;
    const { world, busy, status } = studio.snapshot();
    const selection = studio.selection;
    const locked = busy || status !== 'Saved' || !folder.trim();
    function save(kind: LibraryVersion['kind']) {
        const snapshot = (kind === 'Creation' || kind === 'Draft' || kind === 'Collection') && selection
            ? {
                ...createWorld(studio.nextId()),
                name: name.trim() || selection.name,
                ...(kind === 'Draft' && studio.snapshot().draftSource
                    ? { sketch: studio.snapshot().draftSource! }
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
            <div className="row">
                <button disabled={locked} onClick={() => save('World')}>Save world</button>
                {selection && <button disabled={locked} onClick={() => save('Creation')}>Save creation</button>}
                {studio.snapshot().mode === 'Create' && selection && (
                    <button
                        disabled={locked}
                        onClick={() => save('Draft')}
                    >
                        Save draft
                    </button>
                )}
                {selection?.group && studio.snapshot().mode === 'Build' && (
                    <button
                        disabled={locked}
                        onClick={() => save('Collection')}
                    >
                        Save collection
                    </button>
                )}
                {world.game && <button disabled={locked} onClick={() => save('Game')}>Save game template</button>}
            </div>
            <label>
                Import library file<input
                    type="file"
                    accept=".json"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) {
                            importFile(file);
                        }
                    }}
                />
            </label>
        </>
    );
}

function FolderList({ versions, actions }: { versions: LibraryVersion[]; actions: LibraryActions; }) {
    const heads = versionHeads(versions);
    return [...new Set(heads.map((entry) => entry.folder))].map((folder) => (
        <section key={folder}>
            <h3>{folder}</h3>
            {heads.filter((entry) => entry.folder === folder).map((head) => (
                <LibraryCard key={head.id} head={head} versions={versions} actions={actions} />
            ))}
        </section>
    ));
}
