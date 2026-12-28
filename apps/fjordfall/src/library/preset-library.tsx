import {
    useEffect,
    useState,
    type ReactNode
} from 'react';

import { PanelStep, usePanelStep } from '../controls/actions/panel-step.tsx';
import { downloadJson } from './download-json.ts';
import {
    localPresets,
    type PresetChange,
    type SavedPreset
} from './local-presets.ts';
import './preset-library.css';

interface LibraryProps<T> {
    readonly collection: 'patterns' | 'finishes' | 'recipes' | 'templates';
    readonly validate: (value: T) => boolean;
    readonly readFile: (file: File) => Promise<T | string>;
    readonly create?: ((name: string) => T) | undefined;
    readonly apply?: ((file: T) => void) | undefined;
    readonly currentPreview?: ReactNode;
    readonly describe: (file: T) => ReactNode;
}
function Contents<T extends { readonly name: string; }>(
    { collection, validate, readFile, create, apply, describe, currentPreview, close }: LibraryProps<T> & {
        close: () => void;
    }
) {
    const shelf = usePresetLibrary(collection, validate);
    const { kind, pending, status, issue, imported, entries, preview, update } = shelf;

    return (
        <>
            <div className="row preset-header">
                <strong>My {collection}</strong>
                <button onClick={close}>Close</button>
            </div>
            <small>Saved on this device. Export a {kind} to use it elsewhere.</small>
            {currentPreview}
            <PresetForm shelf={shelf} create={create} validate={validate} readFile={readFile} />
            {status && <small role="status">{status}</small>}
            {issue && <small role="alert">{issue}</small>}
            {imported && (
                <div className="preset-card">
                    <div className={collection !== 'patterns' ? 'preset-details' : 'row'}>
                        <strong>Preview · {imported.name}</strong>
                        {describe(imported)}
                    </div>
                    <div className="row">
                        <button disabled={pending} onClick={() => preview(undefined)}>Discard</button>
                        <button className="primary" disabled={pending} onClick={() => void update({ add: imported })}>
                            Save a copy
                        </button>
                    </div>
                </div>
            )}
            {!entries.length && !pending && (
                <small>
                    {kind === 'template' ? 'Save this design or import a template here.' : kind === 'pattern'
                        ? 'Make a tile in Pixel patterns or import one here.'
                        : kind === 'recipe'
                        ? 'Save a recipe in Bring to life or import one here.'
                        : 'Save a finish in Surface effects or import one here.'}
                </small>
            )}
            {entries.map((entry) => (
                <PresetCard
                    key={entry.id}
                    entry={entry}
                    collection={collection}
                    shelf={shelf}
                    apply={apply}
                    close={close}
                    describe={describe}
                />
            ))}
        </>
    );
}
export function PresetLibrary<T extends { readonly name: string; }>(props: LibraryProps<T>) {
    const { origin, open, close } = usePanelStep();
    return (
        <>
            <button aria-haspopup="dialog" onClick={open}>My {props.collection}</button>
            {origin && (
                <PanelStep origin={origin} close={close} label={'My ' + props.collection} className="preset-library">
                    <Contents {...props} close={close} />
                </PanelStep>
            )}
        </>
    );
}
function usePresetLibrary<T extends { readonly name: string; }>(
    collection: LibraryProps<T>['collection'],
    validate: LibraryProps<T>['validate']
) {
    const kind = { patterns: 'pattern', finishes: 'finish', recipes: 'recipe', templates: 'template' }[collection];
    const label = kind[0].toUpperCase() + kind.slice(1);
    const [name, rename] = useState('');
    const [status, report] = useState('');
    const [imported, preview] = useState<T>();
    const [deleting, confirm] = useState('');
    const { entries, refresh, pending, busy, issue, warn } = useStoredPresets(collection, validate);
    async function update(change: PresetChange<T>, savingCurrent = false) {
        busy(true);
        report('');
        warn('');
        try {
            refresh(await localPresets(collection, validate, change));
            report('remove' in change ? label + ' deleted.' : label + ' saved.');
            preview(undefined);
            confirm('');
            if (savingCurrent) {
                rename('');
            }
        }
        catch {
            warn('Could not update the ' + kind + ' library. Check device storage.');
        }
        finally {
            busy(false);
        }
    }

    return {
        kind,
        label,
        pending,
        busy,
        entries,
        name,
        rename,
        status,
        report,
        issue,
        warn,
        imported,
        preview,
        deleting,
        confirm,
        update
    };
}
interface PresetFormProps<T extends { readonly name: string; }>
    extends Pick<LibraryProps<T>, 'create' | 'validate' | 'readFile'> {
    readonly shelf: ReturnType<typeof usePresetLibrary<T>>;
}
function PresetForm<T extends { readonly name: string; }>({ shelf, create, validate, readFile }: PresetFormProps<T>) {
    const { kind, label, pending, busy, report, preview, warn, confirm, name, rename, update } = shelf;
    async function read(file: File) {
        busy(true);
        report('');
        preview(undefined);
        warn('');
        confirm('');
        const entry = await readFile(file);
        if (typeof entry === 'string') {
            warn(entry);
        }
        else {
            preview(entry);
        }
        busy(false);
    }

    const next = create?.(name.trim());
    return (
        <>
            {next && (
                <div className="row">
                    <input
                        aria-label={label + ' name'}
                        placeholder={label + ' name'}
                        disabled={pending}
                        value={name}
                        maxLength={40}
                        onChange={(e) => rename(e.target.value)}
                    />
                    <button disabled={pending || !validate(next)} onClick={() => void update({ add: next }, true)}>
                        Save {kind}
                    </button>
                </div>
            )}
            <label>
                Import {kind}
                <input
                    type="file"
                    accept=".json"
                    disabled={pending}
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) {
                            void read(file);
                        }
                    }}
                />
            </label>
        </>
    );
}
interface PresetCardProps<T extends { readonly name: string; }>
    extends Pick<LibraryProps<T>, 'collection' | 'apply' | 'describe'> {
    readonly entry: SavedPreset<T>;
    readonly shelf: ReturnType<typeof usePresetLibrary<T>>;
    readonly close: () => void;
}
function PresetCard<T extends { readonly name: string; }>(
    { entry, shelf, collection, apply, close, describe }: PresetCardProps<T>
) {
    const { id, file } = entry;
    const { kind, deleting, confirm, pending, update } = shelf;
    return (
        <div className="preset-card">
            <div className={collection !== 'patterns' ? 'preset-details' : 'row'}>
                <strong>{file.name}</strong>
                {describe(file)}
            </div>
            {deleting === id
                ? (
                    <div className="row">
                        <button onClick={() => confirm('')}>Keep</button>
                        <button disabled={pending} onClick={() => void update({ remove: id })}>
                            Confirm delete
                        </button>
                    </div>
                )
                : (
                    <div className="row">
                        {apply && (
                            <button
                                className="primary"
                                aria-label={'Use ' + file.name}
                                onClick={() => {
                                    apply(file);
                                    close();
                                }}
                            >
                                Use
                            </button>
                        )}
                        <button
                            aria-label={'Export ' + file.name}
                            onClick={() => downloadJson(file.name + '.' + kind + '.json', JSON.stringify(file))}
                        >
                            Export
                        </button>
                        <button
                            disabled={pending}
                            aria-label={'Delete ' + file.name}
                            onClick={() => confirm(id)}
                        >
                            Delete
                        </button>
                    </div>
                )}
        </div>
    );
}
function useStoredPresets<T extends { readonly name: string; }>(
    collection: LibraryProps<T>['collection'],
    validate: LibraryProps<T>['validate']
) {
    const [entries, refresh] = useState<SavedPreset<T>[]>([]);
    const [pending, busy] = useState(true);
    const [issue, warn] = useState('');
    useEffect(() => {
        let active = true;
        void localPresets(collection, validate).then((data) => {
            if (active) {
                refresh(data);
            }
        }).catch(() => {
            if (active) {
                warn('Could not read ' + collection + ' on this device.');
            }
        }).finally(() => {
            if (active) {
                busy(false);
            }
        });
        return () => {
            active = false;
        };
    }, [collection, validate]);

    return { entries, refresh, pending, busy, issue, warn };
}
