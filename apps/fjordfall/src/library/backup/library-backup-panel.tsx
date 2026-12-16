import { useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import { downloadJson } from '../download-json.ts';
import type { LibraryVersion } from '../library-version.ts';
import { libraryBackup, readBackup, type BackupPreview } from './library-backup.ts';
import { previewBackup } from './preview-backup.ts';
import { TransferPanel } from './transfer-panel.tsx';

interface BackupProps {
    readonly studio: Studio;
    readonly versions: readonly LibraryVersion[];
    readonly clearNotice: () => void;
    readonly restore: (preview: BackupPreview, choice: 'local' | 'both', success: string) => void;
}
export function LibraryBackupPanel({ studio, versions, restore, clearNotice }: BackupProps) {
    const [reading, setReading] = useState(false);
    const [error, report] = useState('');
    const [preview, review] = useState<BackupPreview>();
    const [filename, setFilename] = useState('');
    async function read(file?: File) {
        setReading(true);
        clearNotice();
        report('');
        review(undefined);
        try {
            const local = await studio.files.readVersions();
            if (!local.right) {
                return report(local.left!);
            }
            if (!file) {
                libraryBackup(local.right).fold(report, (data) => downloadJson('fjordfall-library.json', data));
                return;
            }
            setFilename(file.name);
            const backup = await readBackup(file);
            if (!backup.right) {
                return report(backup.left!);
            }
            (await previewBackup(backup.right, local.right)).fold(report, review);
        }
        catch {
            report('Cannot prepare this backup. Please try again.');
        }
        finally {
            setReading(false);
        }
    }
    function save(choice: 'both' | 'local') {
        if (preview) {
            const count = preview.add.length + (choice === 'both' ? preview.copies.length : 0);
            const success = count
                ? `Restored ${count} ${count === 1 ? 'version' : 'versions'} to My library.`
                : 'Kept local versions. Nothing added.';
            restore(preview, choice, success);
            review(undefined);
        }
    }
    return (
        <fieldset disabled={reading}>
            <p>Back up folders and saved versions. Save your current world first. Presets are separate.</p>
            <button disabled={!versions.length} onClick={() => void read()}>Back up library</button>
            {!preview && <TransferPanel versions={versions} receive={(file) => void read(file)} />}
            {!preview && (
                <label>
                    Restore library backup<input
                        type="file"
                        accept=".json"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) {
                                void read(file);
                            }
                        }}
                    />
                </label>
            )}
            {reading && <p role="status">Checking library…</p>}
            {error && <p role="alert">{error}</p>}
            {preview && (
                <section aria-label="Review backup">
                    <h3>Review backup · {filename}</h3>
                    <p>
                        {preview.add.length} new {preview.add.length === 1 ? 'version' : 'versions'} ·{' '}
                        {preview.unchanged} already here
                    </p>
                    <ul className="backup-entries">
                        {preview.versions.map((v, index) => (
                            <li key={v.id}>
                                <strong>{preview.labels[index]}</strong> · {v.folder} / {v.world.name} · {v.kind}
                                {v.description && ' · ' + v.description}
                            </li>
                        ))}
                    </ul>
                    {preview.copies.length > 0
                        ? (
                            <>
                                <p>
                                    {preview.copies.length}{' '}
                                    conflicting or linked versions. Keep both to save separate copies, or keep local to
                                    add only new versions.
                                </p>
                                <div className="row">
                                    <button onClick={() => save('both')}>Keep both</button>
                                    <button
                                        onClick={() =>
                                            save('local')}
                                    >
                                        Keep local
                                    </button>
                                </div>
                            </>
                        )
                        : <button disabled={!preview.add.length} onClick={() => save('both')}>Restore versions</button>}
                    <button onClick={() => review(undefined)}>Cancel restore</button>
                </section>
            )}
        </fieldset>
    );
}
