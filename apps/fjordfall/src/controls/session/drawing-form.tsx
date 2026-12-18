import { useState } from 'react';
import type { Studio } from '../../world/studio.ts';
import { DrawingSource, useDrawingSource } from '../explorer/drawing-source.tsx';
import { ExplorerPreview } from '../explorer/explorer-preview.tsx';
import { fitDrawing } from '../explorer/wearable.ts';
import type { PlayControls } from '../play-session.tsx';
import { useExplorer } from '../settings/device-settings.tsx';
import { usePlayDialog } from './use-play-dialog.ts';

interface Props {
    readonly studio: Studio;
    readonly session: PlayControls['session'];
    readonly close: () => void;
}

export function DrawingForm({ studio, session, close }: Props) {
    const dialog = usePlayDialog(session.input);
    const { source, item, notice, report } = useDrawingSource(studio);
    const [borrow, choose] = useState('');
    const { explorer, keep, notice: saved, busy } = useExplorer();
    const art = borrow && item && fitDrawing(item);
    const hybrid = art && { ...explorer, wear: { ...explorer.wear, [borrow]: art } };
    function become() {
        if (item && session.become(item)) {
            close();
        }
        else {
            report('Choose a drawing with visible parts while on foot.');
        }
    }
    return (
        <dialog
            className="play-options drawing-form"
            ref={dialog}
            aria-label="Become a drawing"
            onCancel={close}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <div className="row">
                <strong>Become a drawing</strong>
                <button onClick={close}>Close</button>
            </div>
            <DrawingSource {...source} />
            {borrow
                ? (
                    <>
                        <label>
                            Borrow as<select value={borrow} onChange={(e) => choose(e.target.value)}>
                                <option>Tail</option>
                                <option>Wings</option>
                                <option>Fins</option>
                            </select>
                        </label>
                        {hybrid && (
                            <div className="explorer-stage" style={{ height: 150, flexShrink: 0 }}>
                                <ExplorerPreview design={hybrid} yaw={2.85} walking={false} />
                            </div>
                        )}
                        <small role="status">
                            {saved || notice || 'Keep this feature on your local explorer. Remove it in Wear.'}
                        </small>
                        <div className="row">
                            <button onClick={() => choose('')}>Whole drawing</button>
                            <button disabled={!hybrid || busy} onClick={() => hybrid && keep(hybrid)}>
                                Keep feature
                            </button>
                        </div>
                    </>
                )
                : (
                    <>
                        <small role="status">
                            {notice || (item && 'To change back, open the Play menu and choose Be myself.')}
                        </small>
                        <button className="primary" disabled={!item} onClick={become}>Become</button>
                        <button disabled={!item} onClick={() => choose('Tail')}>Borrow a feature</button>
                    </>
                )}
        </dialog>
    );
}
