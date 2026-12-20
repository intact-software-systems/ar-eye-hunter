import { Download, Upload } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { Studio } from '../../world/studio.ts';
import type { ChangeVersions } from '../collection/use-versions.ts';
import { downloadJson } from '../download-json.ts';
import type { LibraryVersion } from '../library-version.ts';
import {
    libraryBackup,
    readBackup,
    type BackupPreview
} from './library-backup.ts';
import { previewBackup } from './preview-backup.ts';
import { TransferPanel } from './transfer-panel.tsx';

interface BackupProps {
    readonly studio: Studio;
    readonly versions: readonly LibraryVersion[];
    readonly clearNotice: () => void;
    readonly change: ChangeVersions;
}

interface FileNotice {
    readonly scope: 'version' | 'backup';
    readonly name: string;
    readonly text: string;
    readonly error: boolean;
}

interface Review {
    readonly preview: BackupPreview;
    readonly name: string;
    readonly source: 'restore' | 'transfer';
}

interface ReviewProps extends Review {
    readonly cancel: () => void;
    readonly restore: (choice: 'local' | 'both') => void;
}

interface PickerProps {
    readonly label: string;
    readonly autoFocus: boolean;
    readonly choose: (file: File, input: HTMLInputElement) => void;
}

type LibraryFiles =
    | { readonly step: 'choose'; readonly origin?: Review['source']; readonly notice?: FileNotice; }
    | { readonly step: 'reading'; readonly scope: FileNotice['scope']; readonly name: string; }
    | { readonly step: 'transfer'; }
    | { readonly step: 'review'; readonly review: Review; };

interface FileChoicesProps {
    readonly files: Extract<LibraryFiles, { step: 'choose' | 'reading'; }>;
    readonly empty: boolean;
    readonly importVersion: PickerProps['choose'];
    readonly read: (file?: File) => void;
    readonly transfer: () => void;
}

export function LibraryBackupPanel({ studio, versions, change, clearNotice }: BackupProps) {
    const [files, show] = useState<LibraryFiles>({ step: 'choose' });
    const importVersion = useVersionImport(studio, change, show);

    async function read(file?: File) {
        clearNotice();
        show({ step: 'reading', scope: 'backup', name: file?.name ?? '' });
        show(await readLibraryBackup(studio, file, files.step === 'transfer' ? 'transfer' : 'restore'));
    }

    async function restore({ preview, name }: Review, choice: 'both' | 'local') {
        const result = await change(studio.files.restoreVersions(preview, choice));
        const count = preview.add.length + (choice === 'both' ? preview.copies.length : 0);
        const success = count
            ? `Restored ${count} ${count === 1 ? 'version' : 'versions'} to My library.`
            : 'Kept local versions. Nothing added.';
        show({ step: 'choose', notice: { scope: 'backup', name, text: result.left ?? success, error: !result.right } });
    }

    if (files.step === 'review') {
        return (
            <BackupReview
                {...files.review}
                restore={(choice) => void restore(files.review, choice)}
                cancel={() => show({ step: 'choose', origin: files.review.source })}
            />
        );
    }
    if (files.step === 'transfer') {
        return (
            <TransferPanel
                versions={versions}
                receive={read}
                backup={() => void read()}
                cancel={() => show({ step: 'choose', origin: 'transfer' })}
            />
        );
    }
    return (
        <FileChoices
            files={files}
            empty={!versions.length}
            importVersion={importVersion}
            read={read}
            transfer={() => show({ step: 'transfer' })}
        />
    );
}

function useVersionImport(studio: Studio, change: ChangeVersions, show: (files: LibraryFiles) => void) {
    const pending = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => () => pending.current?.abort(), []);

    return async function importVersion (file: File, input: HTMLInputElement) {
        const library = input.closest('details');
        const dialog = input.closest('dialog');
        if (!library?.open || dialog && !dialog.open) {
            return;
        }

        // Native open attributes change before the queued toggle events reset the panel.
        const session = new AbortController();
        pending.current = session;
        const exit = new MutationObserver(() => session.abort());
        exit.observe(library, { attributeFilter: ['open'] });
        if (dialog) {
            exit.observe(dialog, { attributeFilter: ['open'] });
        }

        show({ step: 'reading', scope: 'version', name: file.name });
        try {
            const result = await change(studio.files.importVersion(file, session.signal));
            if (session.signal.aborted) {
                show({ step: 'choose' });
                return;
            }
            const text = result.right ? 'Added a copy to My library.' : result.left + ' Choose another library file.';
            show({ step: 'choose', notice: { scope: 'version', name: file.name, text, error: !result.right } });
        }
        finally {
            exit.disconnect();
            pending.current = undefined;
        }
    };
}

function FileChoices({ files, empty, importVersion, read, transfer }: FileChoicesProps) {
    const notice = files.step === 'choose' ? files.notice : undefined;
    const origin = files.step === 'choose' ? files.origin : undefined;
    return (
        <fieldset disabled={files.step === 'reading'} className="library-files">
            <section aria-label="One version">
                <h3>One version</h3>
                <small>Use Export library file on a saved item. Import adds a separate copy without history.</small>
                <FilePicker label="Import library file" choose={importVersion} autoFocus={false} />
                {files.step === 'reading' && files.scope === 'version' && (
                    <p role="status">
                        Importing <bdi>{files.name}</bdi>
                    </p>
                )}
                {notice?.scope === 'version' && <FileResult notice={notice} />}
            </section>
            <section aria-label="Library backup">
                <h3>Library backup</h3>
                <small>
                    All folders and saved versions, including history. Save your world first. Presets are separate.
                </small>
                <button disabled={empty} onClick={() => read()}>
                    <Download />Back up library
                </button>
                <FilePicker label="Restore library backup" choose={read} autoFocus={origin === 'restore'} />
                <small>Review the backup before adding versions.</small>
                {files.step === 'reading' && files.scope === 'backup' && (
                    <p role="status">
                        Checking library… <bdi>{files.name}</bdi>
                    </p>
                )}
                {notice?.scope === 'backup' && <FileResult notice={notice} />}
            </section>
            <section aria-label="Device transfer">
                <h3>Device transfer</h3>
                <small>Send one version or the whole library over Wi-Fi. The receiver chooses what to keep.</small>
                <button autoFocus={origin === 'transfer'} onClick={transfer}>Transfer between devices</button>
            </section>
        </fieldset>
    );
}

function FilePicker({ label, choose, autoFocus }: PickerProps) {
    return (
        <label className="library-picker">
            <Upload />
            {label}
            <input
                type="file"
                accept=".json"
                autoFocus={autoFocus}
                onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) {
                        choose(file, event.currentTarget);
                    }
                }}
            />
        </label>
    );
}

function FileResult({ notice }: { readonly notice: FileNotice; }) {
    const result = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        result.current?.scrollIntoView({ block: 'center' });
    }, [notice]);
    return (
        <p ref={result} role={notice.error ? 'alert' : 'status'}>
            <bdi>{notice.name}</bdi> <span>{notice.text}</span>
        </p>
    );
}

function BackupReview({ preview, name, cancel, restore }: ReviewProps) {
    const heading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => {
        heading.current?.focus();
        heading.current?.scrollIntoView({ block: 'start' });
    }, []);
    return (
        <section className="library-files" aria-label="Review backup">
            <h3 tabIndex={-1} ref={heading}>
                Review backup · <bdi>{name}</bdi>
            </h3>
            <p>
                {preview.add.length} new {preview.add.length === 1 ? 'version' : 'versions'} · {preview.unchanged}{' '}
                already here
            </p>
            <ul className="backup-entries" tabIndex={0}>
                {preview.versions.map((version, index) => (
                    <li key={version.id}>
                        <strong>{preview.labels[index]}</strong> · {version.folder} / {version.world.name} ·{' '}
                        {version.kind}
                        {version.description && ' · ' + version.description}
                    </li>
                ))}
            </ul>
            {preview.copies.length > 0
                ? (
                    <>
                        <p>
                            {preview.copies.length}{' '}
                            conflicting or linked versions. Keep both to save separate copies, or keep local to add only
                            new versions.
                        </p>
                        <div className="library-actions">
                            <button onClick={() => restore('both')}>Keep both</button>
                            <button onClick={() => restore('local')}>Keep local</button>
                        </div>
                    </>
                )
                : (
                    <button className="primary" disabled={!preview.add.length} onClick={() => restore('both')}>
                        Restore versions
                    </button>
                )}
            <button onClick={cancel}>Cancel restore</button>
        </section>
    );
}

async function readLibraryBackup(
    studio: Studio,
    file: File | undefined,
    source: Review['source']
): Promise<LibraryFiles> {
    function failure(text: string): LibraryFiles {
        return { step: 'choose', notice: { scope: 'backup', name: file?.name ?? '', text, error: true } };
    }
    try {
        const local = await studio.files.readVersions();
        if (!local.right) {
            return failure(local.left!);
        }
        if (!file) {
            const backup = libraryBackup(local.right);
            if (!backup.right) {
                return failure(backup.left!);
            }
            downloadJson('fjordfall-library.json', backup.right);
            return { step: 'choose' };
        }
        const backup = await readBackup(file);
        if (!backup.right) {
            return failure(backup.left + ' Choose another backup.');
        }
        const result = await previewBackup(backup.right, local.right);
        if (!result.right) {
            return failure(result.left + ' Choose another backup.');
        }
        return { step: 'review', review: { preview: result.right, name: file.name, source } };
    }
    catch {
        return failure('Cannot prepare this backup. Please try again.');
    }
}
