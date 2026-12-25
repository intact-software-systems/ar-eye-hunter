import {
    useEffect,
    useRef,
    type RefObject
} from 'react';

import { createDefaultTabSessionStorage } from '@shared-web/browser/page-reload/create-default-tab-session-storage.ts';

import type { ArenaPageClock } from './arena-page-clock.ts';
import { ArenaCanvasRuntime } from './scene/arena-canvas-runtime.ts';
import type { ArenaSceneClock, BabylonArenaProps } from './scene/arena-scene-contracts.ts';
import { ArenaSceneControls, useArenaSceneControls } from './scene/arena-scene-controls.tsx';
import type { ArenaSceneRuntime } from './scene/arena-scene-runtime.ts';
import { toArenaSceneClock } from './scene/to-arena-scene-clock.ts';

interface ArenaCanvasProps extends BabylonArenaProps, Pick<ArenaSceneClock, 'compareDeadline'> {
    readonly clock: ArenaPageClock;
}

interface ArenaCanvasView {
    readonly canvasRef: RefObject<HTMLCanvasElement | null>;
    readonly runtimeRef: RefObject<ArenaSceneRuntime | undefined>;
    readonly controls: ReturnType<typeof useArenaSceneControls>;
}

export function BabylonArena(props: ArenaCanvasProps) {
    const { canvasRef, runtimeRef, controls } = useArenaCanvasRuntime(props);
    return (
        <div className="arena-shell" data-room-ready={props.roomReady ? 'true' : 'false'}>
            <canvas
                ref={canvasRef}
                className="arena-canvas"
                aria-label="AR Eye Hunter gameplay canvas"
                {...props.diagnosticsAttributes}
            />
            {!props.roomReady && (
                <div className="arena-blocker">
                    <div className="arena-blocker__panel">
                        {props.rejoining
                            ? 'Reconnecting...'
                            : 'Solo systems hot. Join or create a Rallar room for peer chaos.'}
                    </div>
                </div>
            )}
            {!props.spectating && (
                <div className="crosshair" aria-hidden="true">
                    <span />
                </div>
            )}
            {!props.spectating && <ArenaSceneControls controls={controls} runtimeRef={runtimeRef} />}
            <div className="mobile-rotate-prompt" role="status">
                <strong>Rotate for combat</strong>
                <span>Landscape gives your thumbs room to misbehave.</span>
            </div>
        </div>
    );
}

function useArenaCanvasRuntime(props: ArenaCanvasProps): ArenaCanvasView {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const runtimeRef = useRef<ArenaSceneRuntime | undefined>(undefined);
    const propsRef = useRef(props);
    const canvasRuntimeRef = useRef<ArenaCanvasRuntime | undefined>(undefined);
    const controls = useArenaSceneControls(runtimeRef, props.localColor);
    useEffect(() => {
        propsRef.current = props;
    }, [props]);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        const runtime = new ArenaCanvasRuntime(canvas);
        canvasRuntimeRef.current = runtime;
        return () => {
            runtimeRef.current = undefined;
            canvasRuntimeRef.current = undefined;
            runtime.stop();
        };
    }, []);
    useEffect(() => {
        runtimeRef.current = canvasRuntimeRef.current?.startScene({
            props: propsRef,
            mobileSettings: controls.mobileSettings,
            audioSettings: controls.audioSettings,
            clock: toArenaSceneClock({
                page: props.clock,
                roomId: props.roomId,
                compareDeadline: (deadlineEpochMs) => propsRef.current.compareDeadline(deadlineEpochMs)
            }),
            tabStorage: createDefaultTabSessionStorage()
        });
    }, [
        props.clock,
        props.localColor,
        props.localSessionId,
        props.localUsername,
        props.roomId,
        props.spectating
    ]);
    useEffect(() => {
        runtimeRef.current?.refreshPresentation();
    }, [props]);
    return { canvasRef, runtimeRef, controls };
}
