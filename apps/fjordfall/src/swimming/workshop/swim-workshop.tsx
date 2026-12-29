import { Gamepad2, Waves } from 'lucide-react';

import { TravelWorkshop } from '../../abilities/travel/travel-workshop.tsx';
import { WorkshopFeedback } from '../../controls/actions/studio-notice.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import { FaceWorkshop } from '../../drawing/face/face-workshop.tsx';
import type { SwimmerDesign } from '../../drawing/swimmer-design.ts';
import { companionModel } from '../../play/companions/travelling-companion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { LaunchStudio } from '../../world/launch/launch-studio.tsx';
import type { Studio } from '../../world/studio.ts';
import { FinButton } from '../fin-editor.tsx';
import { useMotionFocus } from '../motion-picker.tsx';
import type { ParkedSwim, SwimReturn } from '../parked-swim.ts';
import type { SwimRecipe } from '../prepare-island.ts';
import { LoopEditor } from '../swim-path.tsx';
import { cancel, useWorkshopDialog } from './use-workshop-dialog.ts';
import {
    useAutomaticReturn,
    useGreeting,
    useWorkshop,
    withoutTravelControls
} from './use-workshop.ts';
import {
    Awakening,
    WorkshopChoices,
    WorkshopControls,
    WorkshopPreview
} from './workshop-choices.tsx';

import './swim-workshop.css';

export interface WorkshopProps {
    readonly playFirst?: boolean;
    readonly audio: SoundBank;
    readonly studio: Studio;
    readonly item: WorldObject;
}

export interface SessionProps extends WorkshopProps {
    readonly clearParked: () => void;
    readonly park: (saved: ParkedSwim) => void;
    readonly shape: () => void;
    readonly resume: SwimReturn | undefined;
    readonly designAtReturn: SwimmerDesign | undefined;
    readonly dialog: React.RefObject<HTMLDialogElement | null>;
    readonly close: () => void;
    readonly recipe: SwimRecipe;
    readonly change: (recipe: SwimRecipe) => void;
}

const steps = ['Play in world', 'Swim', 'Choose world', 'Release fish'] as const;

export function SwimWorkshop(props: WorkshopProps) {
    const draftKey = JSON.stringify([props.studio.snapshot().world.id, props.item.id]);
    return <DraftWorkshop {...props} key={draftKey} draftKey={draftKey} />;
}
export interface DraftProps extends WorkshopProps {
    readonly draftKey: string;
}

function DraftWorkshop(props: DraftProps) {
    const { session, dialog, show, editing, loading, parked, reset, closeWorkshop } = useWorkshopDialog(props);
    const moves = 'Swim · Fly · Drive';
    return (
        <>
            {editing
                ? <FinButton item={props.item} open={show} disabled={false} />
                : (
                    <button
                        className={props.playFirst ? 'primary' : undefined}
                        disabled={loading}
                        aria-busy={loading}
                        aria-label={parked ? 'Place in water' : 'Play in world'}
                        aria-description={parked ? undefined : 'Preview moves including ' + moves}
                        onClick={(event) => {
                            event.currentTarget.focus();
                            show();
                        }}
                    >
                        {parked ? <Waves aria-hidden="true" /> : <Gamepad2 aria-hidden="true" />}
                        <span>
                            {parked ? 'Place in water' : 'Play in world'}
                            {!parked && (
                                <>
                                    <br />
                                    <small>
                                        Preview moves<span className="move-examples">{moves}</span>
                                    </small>
                                </>
                            )}
                        </span>
                    </button>
                )}
            <dialog
                aria-label={editing ? 'Swim direction and fin' : 'Play in world'}
                className="swim-workshop"
                ref={dialog}
                onCancel={(event) => cancel(event, props.studio, closeWorkshop)}
                onClose={reset}
            >
                {session && <WorkshopSession {...props} {...session} />}
            </dialog>
        </>
    );
}

export type Workshop = ReturnType<typeof useWorkshop>;

function WorkshopSession(props: SessionProps) {
    const workshop = useWorkshop(props);
    useAutomaticReturn(workshop);
    const { greeting, welcome, finish, replay } = useGreeting(workshop);
    const { studio, source, close, launching, launch, recipes, area } = workshop;
    useMotionFocus(props.dialog, launching ?? workshop.travel);
    if (workshop.face) {
        return <FaceWorkshop studio={studio} source={source} close={close} back={() => workshop.showFace(false)} />;
    }
    if (workshop.travel) {
        return (
            <TravelWorkshop
                originalRoute={workshop.originalRoute}
                studio={studio}
                source={source}
                name={workshop.travel}
                back={() => workshop.chooseTravel(undefined)}
                cancel={close}
            />
        );
    }
    if (launching) {
        return (
            <WorkshopFeedback studio={studio} localAlert={false}>
                <LaunchStudio
                    originalRoute={workshop.originalRoute}
                    studio={studio}
                    source={source}
                    travel={launching === 'Companion'
                        ? { kind: 'Companion', model: companionModel(source) }
                        : launching !== 'Choose'
                        ? { kind: launching, model: withoutTravelControls(source) }
                        : undefined}
                    back={() => launch(undefined)}
                    cancel={close}
                />
            </WorkshopFeedback>
        );
    }
    return (
        <WorkshopFeedback studio={studio} localAlert={!!workshop.finEdit}>
            <WorkshopHeader {...workshop} />
            {area || recipes ? <WorkshopChoices {...workshop} /> : (
                <LoopEditor>
                    {welcome && greeting
                        ? <Awakening studio={studio} item={source} finish={finish} />
                        : <WorkshopPreview {...workshop} replay={welcome ? replay : undefined} />}

                    <WorkshopControls {...workshop} finish={finish} />
                </LoopEditor>
            )}
        </WorkshopFeedback>
    );
}

function WorkshopHeader(workshop: Workshop) {
    const { step, recipes, area, launch, close, back, shape } = workshop;
    const title = workshop.finEdit ? 'Swim & fin' : area ? 'Choose area' : recipes ? 'Motion recipes' : steps[step];
    return (
        <div className="row">
            <button data-creation-back={step && !workshop.finEdit ? 'step' : 'workshop'} onClick={back}>
                Back
            </button>
            {step === 0 && !recipes && !area && !workshop.finEdit
                ? (
                    <button className="friend-start" data-motion="Companion" onClick={() => launch('Companion')}>
                        Make a friend
                    </button>
                )
                : step === 3 && !area
                ? (
                    <button onClick={workshop.trial ? shape : back}>
                        Back to Shape
                    </button>
                )
                : <strong>{title}</strong>}
            <button onClick={close}>Cancel</button>
        </div>
    );
}
