import type { Studio } from '../../world/studio.ts';
import { DrawingSource, useDrawingSource } from '../explorer/drawing-source.tsx';
import type { PlayControls } from '../play-session.tsx';
import { usePlayDialog } from './use-play-dialog.ts';

interface Props {
    readonly studio: Studio;
    readonly session: PlayControls['session'];
    readonly close: () => void;
}

export function DrawingForm({ studio, session, close }: Props) {
    const dialog = usePlayDialog(session.input);
    const { source, item, notice, report } = useDrawingSource(studio);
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
            <small role="status">
                {notice || (item && 'To change back, open the Play menu and choose Be myself.')}
            </small>
            <button className="primary" disabled={!item} onClick={become}>Become</button>
        </dialog>
    );
}
