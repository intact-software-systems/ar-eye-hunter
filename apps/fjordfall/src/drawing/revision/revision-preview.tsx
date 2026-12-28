import { useEffect, useRef, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import type { StudioView } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { AREA, computeSize, computeVolume, GRID_SIZE } from '../extrusion.ts';
import { MountPicker } from '../mount-picker.tsx';

function Profile({ item, title }: { item: WorldObject; title: string; }) {
    const { sketch } = item;
    const volume = computeVolume(sketch);
    const size = computeSize(volume, item.scale);
    const paths = new Map<number, string>();
    const hidden = new Set(item.parts?.filter((p) => p.hidden).flatMap((p) => p.blocks));
    const pixels = new Map<number, number>();
    for (let i = 0; i < volume.cells.length; i++) {
        if (!volume.cells[i] || hidden.has(i)) {
            continue;
        }
        const layer = Math.floor(i / AREA);
        const row = Math.floor(i % AREA / GRID_SIZE);
        pixels.set(row * 100 + i % GRID_SIZE, volume.cells[i]);
        pixels.set(row * 100 + 68 + layer, volume.cells[i]);
    }
    for (const [point, ink] of pixels) {
        paths.set(ink, (paths.get(ink) ?? '') + 'M' + point % 100 + ' ' + Math.floor(point / 100) + 'h1v1h-1Z');
    }
    return (
        <div>
            <strong>{title}</strong>
            <svg
                viewBox="0 0 86 64"
                role="img"
                aria-label={title + ' drawing and side view'}
                style={{ display: 'block', width: '100%', background: '#243d53', borderRadius: 8 }}
            >
                <path d="M66 0v64" stroke="#60768a" strokeWidth=".4" />
                {Array.from(paths, ([ink, d]) => <path key={ink} d={d} fill={sketch.palette[ink - 1].colour} />)}
            </svg>
            <small>{volume.count} blocks · {size.depth.toFixed(1)} m deep</small>
        </div>
    );
}

export function RevisionPreview({ studio }: { studio: Studio; }) {
    const modal = useRef<HTMLDialogElement>(null);
    const { revision, notice } = studio.snapshot();
    const visible = !!revision;
    useEffect(() => {
        const dialog = modal.current;
        if (visible) {
            dialog?.showModal();
        }
        return () => dialog?.close();
    }, [visible]);
    if (!revision) {
        return null;
    }
    const { before, after, details, blocked, saving } = revision;
    return (
        <dialog
            ref={modal}
            aria-label="Review changes"
            onCancel={(event) => {
                event.preventDefault();
                if (!saving) {
                    void studio.resolveRevision('cancel');
                }
            }}
        >
            <h2>{revision.kind === 'Depth' ? 'Change depth?' : 'Update your creation?'}</h2>
            {!revision.needsFin && !revision.needsFace && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <Profile item={before} title="Before" />
                    <Profile item={after} title="Preview" />
                </div>
            )}
            {details.map((detail) => <p key={detail}>{detail}</p>)}
            {blocked && <p className="warning">{blocked}</p>}
            <RevisionActions studio={studio} revision={revision} notice={notice} />
        </dialog>
    );
}

interface RevisionActionsProps {
    readonly studio: Studio;
    readonly revision: NonNullable<StudioView['revision']>;
    readonly notice: string;
}
function RevisionActions({ studio, revision, notice }: RevisionActionsProps) {
    const { after, blocked, saving, canCopy, needsFin, needsFace } = revision;
    const [fin, choose] = useState<number | 'remove'>();
    const [face, chooseFace] = useState<number | 'remove'>();
    const disabled = saving || (needsFace && face === undefined) || (needsFin && fin === undefined);
    return (
        <>
            {needsFace && (!blocked || canCopy) && (
                <MountRepair kind="Face" item={after} choice={face} choose={chooseFace} saving={saving} />
            )}
            {needsFin && (!blocked || canCopy) && (
                <MountRepair kind="Fin" item={after} choice={fin} choose={choose} saving={saving} />
            )}
            {notice && <p role="status">{notice}</p>}
            <button
                className="primary"
                disabled={disabled || !!blocked}
                onClick={() => void studio.resolveRevision('update', { face, fin })}
            >
                Update creation
            </button>
            {canCopy && (
                <>
                    <small>Keep the original in My library and edit a new copy.</small>
                    <button disabled={disabled} onClick={() => void studio.resolveRevision('copy', { face, fin })}>
                        Create a copy
                    </button>
                </>
            )}
            <button disabled={saving} onClick={() => void studio.resolveRevision('cancel')}>Cancel</button>
        </>
    );
}

interface MountRepairProps {
    readonly kind: 'Face' | 'Fin';
    readonly item: WorldObject;
    readonly choice: number | 'remove' | undefined;
    readonly choose: (choice: number | 'remove') => void;
    readonly saving: boolean;
}

function MountRepair({ kind, item, choice, choose, saving }: MountRepairProps) {
    const name = kind.toLowerCase();
    return (
        <fieldset disabled={saving}>
            <legend>The {name} needs a new spot.</legend>
            <MountPicker
                kind={kind}
                item={item}
                face={typeof choice === 'number' ? choice : undefined}
                select={choose}
            />
            <button aria-pressed={choice === 'remove'} onClick={() => choose('remove')}>Remove {name}</button>
            {kind === 'Fin' && (
                <small>{choice === 'remove' ? 'Fin will be removed. ' : ''}Swimming direction stays the same.</small>
            )}
        </fieldset>
    );
}
