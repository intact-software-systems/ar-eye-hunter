import { BookOpen } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import type { Either } from '@shared/resilience/Either.ts';

import { RecipeLibrary } from '../abilities/recipes/recipe-library.tsx';
import { FinishLibrary, PatternLibrary } from '../materials/pattern-library.tsx';
import { createWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { LibraryBackupPanel } from './backup/library-backup-panel.tsx';
import { LibraryAccount } from './library-account.tsx';
import { LibraryCard, WorkingDraftCard } from './library-card.tsx';
import { versionHeads, type LibraryVersion } from './library-version.ts';
import type { WorkingDraft, WorkingDraftList } from './working-drafts.ts';
import './library.css';

interface LibraryProps {
    readonly expanded?: boolean;
    readonly visible?: boolean;
    readonly studio: Studio;
    readonly close: () => void;
    readonly children: ReactNode;
}
export interface LibraryActions {
    readonly studio: Studio;
    readonly close: () => void;
    readonly save: (draft: Omit<LibraryVersion, 'id'> | WorkingDraft) => Promise<void>;
    readonly message: (notice: string) => void;
}

interface LoadedLibrary {
    readonly studio: Studio;
    readonly revision: number;
}

export function LibraryPanel({ studio, close, children, expanded, visible }: LibraryProps) {
    const [open, setOpen] = useState(expanded ?? false);
    const active = open && (visible ?? true);
    const { versions, notice, message, busy, change } = useVersions(studio, active);
    const [account, setAccount] = useState(false);
    const actions: LibraryActions = {
        studio,
        close,
        message,
        save: (draft) => change(studio.files.saveVersion(draft))
    };
    return (
        <>
            {!account && children}
            <details className="library" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
                <summary>
                    <BookOpen />My library
                </summary>
                <p>Versions stay in this browser. Open a copy to try changes.</p>
                <fieldset disabled={busy}>
                    {notice && <p role="alert">{notice}</p>}
                    {active && !busy && <WorkingDrafts actions={actions} versions={versions} />}
                    <LibraryBackupPanel
                        studio={studio}
                        versions={versions}
                        clearNotice={() => message('')}
                        restore={(preview, choice, success) =>
                            void change(studio.files.restoreVersions(preview, choice), success)}
                    />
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

function useVersions(studio: Studio, active: boolean) {
    const [versions, setVersions] = useState<LibraryVersion[]>([]);
    const [notice, message] = useState('');
    const [loaded, setLoaded] = useState<LoadedLibrary>();
    const [saving, setSaving] = useState(false);
    const revision = studio.files.libraryRevision;
    const ready = loaded?.studio === studio && loaded.revision === revision;
    useEffect(() => {
        if (!active) {
            setLoaded(undefined);
            return;
        }
        if (saving || ready) {
            return;
        }
        let current = true;
        void studio.files.readVersions().then((result) => {
            if (current) {
                result.fold(message, setVersions);
                setLoaded({ studio, revision });
            }
        });
        return () => {
            current = false;
        };
    }, [studio, revision, active, saving, ready]);
    async function change(work: Promise<Either<string, LibraryVersion[]>>, success = '') {
        setSaving(true);
        message('');
        const result = await work;
        result.fold(message, (entries) => {
            setVersions(entries);
            // The result covers this write only. Reopening or a concurrent revision still needs a fresh read.
            setLoaded((previous) => previous && { studio, revision: revision + 1 });
            message(success);
        });
        setSaving(false);
    }
    return { versions, notice, message, busy: saving || !ready, change };
}

function WorkingDrafts({ versions, actions }: { versions: LibraryVersion[]; actions: LibraryActions; }) {
    const [result, setResult] = useState<WorkingDraftList>();
    const [attempt, retry] = useState(0);
    const { studio } = actions;
    const { worlds, busy, status, draftSaving } = studio.snapshot();
    useEffect(() => {
        if (busy || status !== 'Saved' || draftSaving) {
            return;
        }
        let current = true;
        setResult(undefined);
        void studio.files.readWorkingDrafts(versions).then((list) => {
            if (current) {
                setResult(list);
            }
        });
        return () => {
            current = false;
        };
    }, [studio, versions, worlds, busy, status, draftSaving, attempt]);
    if (!result || busy || status !== 'Saved' || draftSaving || (!result.incomplete && !result.drafts.length)) {
        return null;
    }
    return (
        <section>
            <h3>Working drafts</h3>
            <small>Autosaved on this device. Keep a version to back it up or share it.</small>
            {result.drafts.map((entry) => <WorkingDraftCard key={entry.world.id} entry={entry} actions={actions} />)}
            {result.incomplete && (
                <>
                    <small>
                        Some drafts could not open. Check their saved worlds or reload after saving your work.
                    </small>
                    <button onClick={() => retry(attempt + 1)}>Retry drafts</button>
                </>
            )}
        </section>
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
