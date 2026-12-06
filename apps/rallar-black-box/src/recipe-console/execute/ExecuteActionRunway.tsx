import type { RallarBlackBoxDistributedRunState } from '@shared-test/rallar-bb-test/distributed-run.ts';
import { useEffect, useRef, type Ref } from 'react';
import type { ExecuteAction, ExecuteActionPolicy, ExecuteConnectionTruth } from './execute-action-policy.ts';
import type { ExecuteNextAction } from './execute-next-action.ts';
import styles from './ExecuteActionRunway.module.css';
import { ExecuteLifecycleStrip } from './ExecuteLifecycleStrip.tsx';

type ActionListener = () => void | Promise<void>;

export function ExecuteActionRunway({
    next,
    policy,
    busyAction,
    runState,
    connection,
    distributedRunId,
    recipeLabel,
    primaryButtonRef,
    refreshButtonRef,
    cancelButtonRef,
    onResolve,
    onCreate,
    onStage,
    onReviewStart,
    onMonitor,
    onCancel,
    onRefresh,
    onExport
}: Readonly<{
    next: ExecuteNextAction;
    policy: ExecuteActionPolicy;
    busyAction?: ExecuteAction;
    runState?: RallarBlackBoxDistributedRunState;
    connection: ExecuteConnectionTruth;
    distributedRunId?: string;
    recipeLabel?: string;
    primaryButtonRef?: Ref<HTMLButtonElement>;
    refreshButtonRef?: React.Ref<HTMLButtonElement>;
    cancelButtonRef?: React.Ref<HTMLButtonElement>;
    onResolve: ActionListener;
    onCreate: ActionListener;
    onStage: ActionListener;
    onReviewStart: ActionListener;
    onMonitor: ActionListener;
    onCancel: ActionListener;
    onRefresh: ActionListener;
    onExport: ActionListener;
}>) {
    const primaryRef = useRef<HTMLButtonElement>(null);
    const currentFocusRef = useRef<HTMLDivElement>(null);
    const recoverFocusRef = useRef(false);
    const observedBusyRef = useRef(false);
    const onPrimaryAction = resolvePrimaryActionListener(next.step, {
        onResolve,
        onCreate,
        onStage,
        onReviewStart,
        onMonitor,
        onRefresh
    });
    const showSecondaryRefresh = next.step !== 'refresh-control' &&
        next.step !== 'connect-agents';
    const showSecondaryActions = showSecondaryRefresh ||
        policy.export.enabled || policy.cancel.enabled || busyAction === 'cancel';
    useEffect(() => {
        if (!recoverFocusRef.current) {
            return;
        }
        if (busyAction !== undefined) {
            observedBusyRef.current = true;
            return;
        }
        if (!observedBusyRef.current) {
            return;
        }
        const primary = primaryRef.current;
        if (primary && !primary.disabled) {
            primary.focus();
        }
        else {
            currentFocusRef.current?.focus();
        }
        recoverFocusRef.current = false;
        observedBusyRef.current = false;
    }, [busyAction, next.step]);

    return (
        <section
            aria-busy={busyAction !== undefined}
            aria-label="Execute next action"
            className={styles.runway}
            data-execute-action-runway
        >
            <ExecuteLifecycleStrip nextStep={next.step} runState={runState} />
            <div className={styles.current} ref={currentFocusRef} tabIndex={-1}>
                <div className={styles.summary}>
                    <p>Next</p>
                    <h2>{busyAction ? `${executeActionProgressLabel(busyAction)} in progress` : next.label}</h2>
                    <span>
                        {[
                            distributedRunId,
                            recipeLabel,
                            `${next.targetCount} selected ${next.targetCount === 1 ? 'target' : 'targets'}`,
                            `${connection} control truth`
                        ].filter(Boolean).join(' · ')}
                    </span>
                </div>
                {onPrimaryAction
                    ? (
                        <button
                            className={styles.primary}
                            disabled={!next.enabled || busyAction !== undefined}
                            onClick={() => {
                                recoverFocusRef.current = isDirectExecuteStep(next.step) &&
                                    document.activeElement === primaryRef.current;
                                observedBusyRef.current = false;
                                void onPrimaryAction();
                            }}
                            ref={(node) => {
                                primaryRef.current = node;
                                setExternalRef(primaryButtonRef, node);
                            }}
                            type="button"
                        >
                            {next.label}
                        </button>
                    )
                    : (
                        <p aria-live="polite" className={styles.waiting} role="status">
                            <span className={styles.visuallyHidden}>{next.label}.</span>
                            {next.reason ?? next.label}
                        </p>
                    )}
            </div>
            {showSecondaryActions
                ? (
                    <div className={styles.secondary}>
                        {showSecondaryRefresh
                            ? (
                                <button
                                    disabled={!policy.refresh.enabled || busyAction !== undefined}
                                    onClick={() => void onRefresh()}
                                    ref={refreshButtonRef}
                                    type="button"
                                >
                                    Refresh
                                </button>
                            )
                            : null}
                        {policy.export.enabled
                            ? (
                                <button
                                    disabled={busyAction !== undefined}
                                    onClick={() => void onExport()}
                                    type="button"
                                >
                                    Export artifact
                                </button>
                            )
                            : null}
                        {policy.cancel.enabled || busyAction === 'cancel'
                            ? (
                                <button
                                    className={styles.cancel}
                                    disabled={!policy.cancel.enabled || busyAction !== undefined}
                                    onClick={() => void onCancel()}
                                    ref={cancelButtonRef}
                                    type="button"
                                >
                                    Cancel run
                                </button>
                            )
                            : null}
                    </div>
                )
                : null}
            {next.reason && onPrimaryAction
                ? (
                    <details className={styles.reason}>
                        <summary>Why can’t I continue?</summary>
                        <p>{next.reason}</p>
                    </details>
                )
                : null}
        </section>
    );
}

function isDirectExecuteStep(step: ExecuteNextAction['step']): boolean {
    return step === 'resolve' || step === 'create' || step === 'stage';
}

function setExternalRef<T>(ref: Ref<T> | undefined, value: T | null): void {
    if (typeof ref === 'function') {
        ref(value);
    }
    else if (ref) {
        ref.current = value;
    }
}

function resolvePrimaryActionListener(
    step: ExecuteNextAction['step'],
    listeners: Readonly<{
        onResolve: ActionListener;
        onCreate: ActionListener;
        onStage: ActionListener;
        onReviewStart: ActionListener;
        onMonitor: ActionListener;
        onRefresh: ActionListener;
    }>
): ActionListener | undefined {
    switch (step) {
        case 'refresh-control':
            return listeners.onRefresh;
        case 'resolve':
            return listeners.onResolve;
        case 'create':
            return listeners.onCreate;
        case 'stage':
            return listeners.onStage;
        case 'review-start':
            return listeners.onReviewStart;
        case 'monitor':
            return listeners.onMonitor;
        case 'connect-agents':
        case 'registering':
        case 'waiting-for-ack':
            return undefined;
    }
}

function executeActionProgressLabel(action: ExecuteAction): string {
    return action === 'resolve'
        ? 'Resolve targets'
        : action === 'create'
        ? 'Create draft'
        : action === 'stage'
        ? 'Stage run'
        : action === 'start'
        ? 'Start run'
        : action === 'cancel'
        ? 'Cancel run'
        : action === 'export'
        ? 'Export artifact'
        : 'Refresh';
}
