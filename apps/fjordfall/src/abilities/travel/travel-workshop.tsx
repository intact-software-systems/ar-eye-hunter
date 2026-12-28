import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { WorkshopFeedback } from '../../controls/actions/studio-notice.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { LaunchHeader } from '../../world/launch/launch-header.tsx';
import { LaunchStudio } from '../../world/launch/launch-studio.tsx';
import { PaintedJoints } from './painted-joints.tsx';
import { RidePreview } from './ride-preview.tsx';
import type { TravelControl } from './travel-design.ts';
import type { TravelWorkshopProps } from './use-travel-draft.ts';
import { useTravelEditor } from './use-travel-editor.ts';

export function TravelParts({ studio, item }: RuleFocus) {
    const [name, open] = useState<TravelControl>();
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if (name) {
            ref.current?.showModal();
        }
    }, [name]);
    const close = () => open(undefined);
    return (
        <>
            <button onClick={() => open('Fly')}>Wings</button>
            <button onClick={() => open('Drive')}>Wheels</button>
            {name && (
                <dialog
                    ref={ref}
                    className="swim-workshop travel-parts"
                    aria-label={name === 'Fly' ? 'Wings' : 'Wheels'}
                    onCancel={close}
                >
                    <TravelWorkshop studio={studio} source={item} name={name} cancel={close} />
                </dialog>
            )}
        </>
    );
}

export function TravelWorkshop(props: TravelWorkshopProps) {
    const { studio, name, back, cancel } = props;
    const editor = useTravelEditor(props);
    const { view, original, launch, launching, model } = editor;
    const { kit, mark, marking, painting } = editor;
    const { recordPainting, showExtra, change } = editor;
    if (marking && typeof model !== 'string') {
        return (
            <PaintedJoints
                item={kit ?? model}
                prior={painting}
                name={name}
                nextId={studio.nextId}
                back={() => mark(false)}
                preview={(next, applied) => {
                    recordPainting(applied);
                    showExtra(false);
                    change(next);
                    mark(false);
                }}
            />
        );
    }
    if (launching && typeof model !== 'string') {
        return (
            <WorkshopFeedback studio={studio} localAlert={false}>
                <LaunchStudio
                    originalRoute={props.originalRoute}
                    studio={studio}
                    source={original}
                    travel={{ model, kind: name === 'Fly' ? 'Bird' : 'Vehicle' }}
                    travelPreview={launching}
                    back={() => launch(undefined)}
                    cancel={cancel}
                />
            </WorkshopFeedback>
        );
    }
    return (
        <>
            {back
                ? <LaunchHeader title={name + ' preview'} busy={view.busy} back={back} cancel={cancel} />
                : (
                    <div className="row">
                        <strong>{name === 'Fly' ? 'Wings · Fly' : 'Wheels · Drive'}</strong>
                        <button onClick={cancel}>Cancel</button>
                    </div>
                )}
            {typeof model === 'string'
                ? <p role="alert">{model}</p>
                : <RidePreview editor={editor} model={model} name={name} physics={!!back} studio={studio} />}
        </>
    );
}
