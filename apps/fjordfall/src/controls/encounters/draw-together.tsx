import {
    createContext,
    useContext,
    useState,
    type ReactNode
} from 'react';

import { createSketch } from '../../drawing/extrusion.ts';
import { firstShape } from '../../drawing/forms/first-shape.ts';
import { QuickSketch } from '../../drawing/quick-sketch.tsx';
import { creativeSpot } from '../../play/creative-spot.ts';
import { createObject, type GroundPoint } from '../../world/fjord-world.ts';
import { createPlacementDraft } from '../../world/release-creation.ts';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { usePlayDialog } from '../session/use-play-dialog.ts';

const StartDrawing = createContext<(() => boolean) | undefined>(undefined);

export function DrawTogether({ close }: { readonly close: () => void; }) {
    const begin = useContext(StartDrawing);
    return begin && (
        <button
            onClick={() => {
                if (begin()) {
                    close();
                }
            }}
        >
            Draw here
        </button>
    );
}

interface DrawingHost {
    readonly input: PlayerInput;
    readonly studio: Studio;
    readonly remember: (creation?: string, idea?: string) => GroundPoint | undefined;
    readonly children: ReactNode;
}

export function DrawingInvitation({ input, studio, remember, children }: DrawingHost) {
    const [spot, show] = useState<GroundPoint>();
    function begin() {
        const point = remember();
        if (!point) {
            studio.message('Stand on clear ground to draw here.');
        }
        show(point);
        return !!point;
    }
    return (
        <StartDrawing value={begin}>
            {children}
            {spot && (
                <NewIdea
                    invitation="Stage"
                    remember={remember}
                    studio={studio}
                    input={input}
                    spot={spot}
                    close={() => show(undefined)}
                />
            )}
        </StartDrawing>
    );
}

interface IdeaProps extends Pick<DrawingHost, 'remember'> {
    readonly invitation?: 'Stage';
    readonly input: PlayerInput;
    readonly studio: Studio;
    readonly spot: GroundPoint;
    readonly close: () => void;
}

export function NewIdea(props: IdeaProps) {
    const { close } = props;
    const { ref, paper, draw, busy, issue, idea, preview } = useIdeaPreview(props);
    const [guide, toggle] = useState(true);
    return (
        <dialog
            ref={ref}
            aria-label="Draw together"
            className="swim-workshop new-idea"
            onKeyDown={(event) => event.stopPropagation()}
            onCancel={(e) => {
                e.preventDefault();
                if (!busy) {
                    close();
                }
            }}
        >
            <div className="row">
                <strong>{idea}?</strong>
                <button disabled={busy} aria-pressed={guide} onClick={() => toggle(!guide)}>Guide</button>
                <button disabled={busy} onClick={close}>Cancel</button>
            </div>
            <small>Draw anything. Preview saves a copy in My library.</small>
            <div inert={busy} data-idea={idea} className={guide && idea !== 'Free drawing' ? 'stage-guide' : ''}>
                <QuickSketch sketch={paper} change={draw} next={preview} label="Preview here" />
            </div>
            {issue && <small role="alert">{issue}</small>}
        </dialog>
    );
}

function useIdeaPreview({ invitation, remember, studio, input, spot, close }: IdeaProps) {
    const ref = usePlayDialog(input);
    const [world] = useState(studio.snapshot().world);
    const [paper, draw] = useState(createSketch);
    const [busy, save] = useState(false);
    const [issue, report] = useState('');
    const idea = creativeSpot(world, spot, invitation)?.idea ?? 'Free drawing';
    async function preview() {
        const view = studio.snapshot();
        if (busy || view.world !== world || view.busy || view.editing || view.pending || view.status !== 'Saved') {
            report('Finish saving or editing this world first.');
            return;
        }
        const item = createObject({ ...world, sketch: paper }, studio.nextId(), spot);
        const model = { ...item, sketch: firstShape(paper, item.sketch) };
        save(true);
        const saved = await studio.files.writeVersion(createPlacementDraft(model, paper, studio.nextId()), 'keep');
        save(false);
        if (!saved.right) {
            report(saved.left!);
            return;
        }
        if (!ref.current?.open || studio.snapshot().world !== world || studio.snapshot().mode !== 'Play') {
            return;
        }
        remember(undefined, item.id);
        studio.beginCopy({ ...model, libraryVersion: saved.right.id });
        if (studio.snapshot().pending?.id === item.id) {
            studio.placeAt(spot);
            close();
        }
        else {
            report('Saved to My library. Finish your current edit before placing.');
        }
    }
    return { ref, paper, draw, busy, issue, idea, preview };
}
