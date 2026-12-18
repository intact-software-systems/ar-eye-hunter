import { Download, Upload } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import type { WorldLibrary } from '../world/world-library.ts';
import { downloadJson } from './download-json.ts';

interface WorldFilesProps {
    readonly studio: Studio;
    readonly visible: boolean;
    readonly failed: boolean;
}

interface ImportFailure {
    readonly name: string;
    readonly reason: string;
}

interface WorldImport {
    readonly failure: ImportFailure | undefined;
    readonly upload: React.RefObject<HTMLInputElement | null>;
    readonly selectFile: (input: HTMLInputElement) => void;
}

export function WorldFiles({ studio, visible, failed }: WorldFilesProps) {
    const { world, status } = studio.snapshot();
    const section = useRef<HTMLElement>(null);
    const { upload, failure, selectFile } = useWorldImport(studio);

    useLayoutEffect(() => {
        if (visible && (failed || failure)) {
            section.current?.scrollIntoView({ block: 'start' });
        }
    }, [visible, failed, failure]);

    return (
        <section className="world-files" aria-label="Current world" ref={section}>
            <h3>Current world</h3>
            {failed && (
                <p role="alert" className="warning">
                    {status === 'Conflict' && 'Changed in another tab. '}Changes not saved. Export before reloading.
                </p>
            )}
            <div className="library-actions">
                <button className={failed ? 'primary' : ''} onClick={() => downloadWorld(studio.snapshot().world)}>
                    <Download />Export
                </button>
                {status === 'Retry' && <button onClick={() => void studio.files.save()}>Retry</button>}
                <button disabled={status !== 'Saved'} onClick={() => upload.current?.click()}>
                    <Upload />Import
                </button>
            </div>
            {failure && (
                <p role="alert">
                    <bdi>{failure.name}</bdi> · {failure.reason} Your world is unchanged. Import another file.
                </p>
            )}
            <WorldName studio={studio} world={world} />
            <WorldScope status={status} />
            <input
                ref={upload}
                aria-label="Import world"
                hidden
                type="file"
                accept=".json,application/json"
                onChange={(event) => selectFile(event.currentTarget)}
            />
        </section>
    );
}

function useWorldImport(studio: Studio): WorldImport {
    const upload = useRef<HTMLInputElement>(null);
    const session = useRef<AbortController | undefined>(undefined);
    const [failure, setFailure] = useState<ImportFailure>();

    useLayoutEffect(() => {
        const dialog = upload.current?.closest('dialog');
        function endSession() {
            session.current?.abort();
            session.current = undefined;
            setFailure(undefined);
        }

        // The queued toggle event can arrive after the file read completes.
        dialog?.addEventListener('beforetoggle', endSession);
        return () => {
            dialog?.removeEventListener('beforetoggle', endSession);
            session.current?.abort();
        };
    }, []);

    function selectFile(input: HTMLInputElement) {
        const file = input.files?.[0];
        input.value = '';
        if (file && input.closest('dialog')?.open) {
            session.current ??= new AbortController();
            setFailure(undefined);
            void studio.files.import(file, (reason) => setFailure({ name: file.name, reason }), session.current.signal);
        }
    }

    return { upload, failure, selectFile };
}

function WorldScope({ status }: { readonly status: WorldLibrary.Status; }) {
    return (
        <small>
            <span role="status" className="file-save" data-saving={status === 'Saving'}>
                {status === 'Saved' && 'Saved in this browser, visible to anyone using this profile. '}
                {status === 'Saving' && 'Saving… '}
            </span>
            Export this world only. Import opens a new copy.
        </small>
    );
}

interface WorldNameProps {
    readonly studio: Studio;
    readonly world: FjordWorld;
}

function WorldName({ studio, world }: WorldNameProps) {
    return (
        <label>
            Name<input
                defaultValue={world.name}
                key={world.name}
                maxLength={48}
                onBlur={(event) => {
                    const name = event.target.value.trim();
                    if (name && name !== world.name) {
                        studio.commit({ ...world, name });
                    }
                    else {
                        event.target.value = world.name;
                    }
                }}
            />
        </label>
    );
}

export function downloadWorld(world: FjordWorld) {
    downloadJson(world.name + '.fjordfall.json', JSON.stringify(world));
}
