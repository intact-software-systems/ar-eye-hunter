import { useEffect, useRef, useState } from 'react';
import { palette } from '../drawing/palette.ts';
import { downloadJson } from '../library/download-json.ts';
import { localPatterns, type PatternChange, type SavedPattern } from './local-patterns.ts';
import { isPatternFile, readPatternFile, type PatternFile } from './pattern-file.ts';
import type { PixelPattern } from './pixel-pattern.ts';
import './pattern-library.css';

interface LibraryProps {
    readonly current?: PixelPattern;
    readonly usePattern?: (pattern: PixelPattern) => void;
}
function Thumbnail({ pattern }: { pattern: PixelPattern; }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 4 4" style={{ transform: 'rotate(' + pattern.turns * 90 + 'deg)' }}>
            {pattern.tile.map((ink, i) =>
                ink
                    ? (
                        <rect
                            key={i}
                            x={i % 4}
                            y={Math.floor(i / 4)}
                            width={1}
                            height={1}
                            fill={palette[ink - 1].colour}
                        />
                    )
                    : null
            )}
        </svg>
    );
}
function Contents({ current, usePattern, close }: LibraryProps & { close: () => void; }) {
    const [entries, refresh] = useState<SavedPattern[]>([]);
    const [name, rename] = useState('');
    const [pending, busy] = useState(true);
    const [status, report] = useState('');
    const [issue, warn] = useState('');
    const [imported, preview] = useState<PatternFile>();
    const [deleting, confirm] = useState('');
    useEffect(() => {
        let active = true;
        void localPatterns().then((data) => {
            if (active) {
                refresh(data);
            }
        }).catch(() => {
            if (active) {
                warn('Could not read patterns on this device.');
            }
        }).finally(() => {
            if (active) {
                busy(false);
            }
        });
        return () => {
            active = false;
        };
    }, []);
    async function update(change: PatternChange) {
        busy(true);
        report('');
        warn('');
        try {
            refresh(await localPatterns(change));
            report('remove' in change ? 'Pattern deleted.' : 'Pattern saved.');
            preview(undefined);
            confirm('');
            if ('add' in change && change.add.pattern === current) {
                rename('');
            }
        }
        catch {
            warn('Could not update the pattern library. Check device storage.');
        }
        finally {
            busy(false);
        }
    }
    async function read(file: File) {
        busy(true);
        report('');
        preview(undefined);
        warn('');
        confirm('');
        const entry = await readPatternFile(file);
        if (typeof entry === 'string') {
            warn(entry);
        }
        else {
            preview(entry);
        }
        busy(false);
    }
    const next: PatternFile | undefined = current
        ? { format: 'fjordfall-pattern-v1', pattern: current, name: name.trim() }
        : undefined;
    return (
        <>
            <div className="row">
                <strong>My patterns</strong>
                <button onClick={close}>Close</button>
            </div>
            <small>Saved on this device. Export a pattern to use it elsewhere.</small>
            {next && (
                <div className="row">
                    <input
                        aria-label="Pattern name"
                        placeholder="Pattern name"
                        disabled={pending}
                        value={name}
                        maxLength={40}
                        onChange={(e) => rename(e.target.value)}
                    />
                    <button disabled={pending || !isPatternFile(next)} onClick={() => void update({ add: next })}>
                        Save pattern
                    </button>
                </div>
            )}
            <label>
                Import pattern<input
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
            {status && <small role="status">{status}</small>}
            {issue && <small role="alert">{issue}</small>}
            {imported && (
                <div className="pattern-card">
                    <div className="row">
                        <Thumbnail pattern={imported.pattern} />
                        <strong>Preview · {imported.name}</strong>
                    </div>
                    <div className="row">
                        <button disabled={pending} onClick={() => preview(undefined)}>Discard</button>
                        <button className="primary" disabled={pending} onClick={() => void update({ add: imported })}>
                            Save a copy
                        </button>
                    </div>
                </div>
            )}
            {!entries.length && !pending && <small>Make a tile in Pixel patterns or import one here.</small>}
            {entries.map(({ id, file }) => (
                <div key={id} className="pattern-card">
                    <div className="row">
                        <Thumbnail pattern={file.pattern} />
                        <strong>{file.name}</strong>
                        <small>{file.pattern.scale}× · {file.pattern.channel}</small>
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
                                {usePattern && (
                                    <button
                                        className="primary"
                                        aria-label={'Use ' + file.name}
                                        onClick={() => {
                                            usePattern(file.pattern);
                                            close();
                                        }}
                                    >
                                        Use
                                    </button>
                                )}
                                <button
                                    aria-label={'Export ' + file.name}
                                    onClick={() => downloadJson(file.name + '.pattern.json', JSON.stringify(file))}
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
            ))}
        </>
    );
}
export function PatternLibrary(props: LibraryProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, show] = useState(false);
    return (
        <>
            <button
                aria-haspopup="dialog"
                onClick={() => {
                    show(true);
                    dialog.current?.showModal();
                }}
            >
                My patterns
            </button>
            <dialog
                className="pattern-library"
                ref={dialog}
                aria-label="My patterns"
                onClose={(e) => {
                    e.stopPropagation();
                    show(false);
                }}
            >
                {open && <Contents {...props} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}
