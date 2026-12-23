import type { RallarBlackBoxAlmDiagnostics } from '@shared-test/rallar-bb-test/browser/diagnostic-recording/rallar-black-box-alm-diagnostics.ts';
import { checkRtcCaptureCompatibility } from '@shared-web/browser/connection/rallar-rtc-capture-connection-required-error.ts';
import type { RallarDefaults } from '@shared-web/browser/rallar-connection-facade.ts';
import { setBrowserStateReadDiagnosticsSink } from '@shared-web/browser/state-read/diagnostics.ts';
import { resolveRtcCaptureConfiguration } from '@shared/webrtc/rtc-capture-configuration.ts';

import {
    createBlackBoxRallarDiagnosticsPorts,
    createBlackBoxRallarStateReadSink,
    type BlackBoxRallarRuntimeDiagnostics
} from '../black-box-rallar-diagnostics.ts';
import type { BlackBoxRallarConnectionConfig } from '../black-box-rallar-operation-contracts.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';
import { toBlackBoxRallarDefaults } from './black-box-rallar-connection-policy.ts';
import type { BlackBoxRallarConnectionState } from './black-box-rallar-connection-state.ts';
import type { BlackBoxRallarOrderedTrackRate } from './black-box-rallar-ordered-track-rate.ts';
import type { BlackBoxRallarPublicationLimits } from './black-box-rallar-publication-limits.ts';
import type { BlackBoxRallarVolatileLimits } from './black-box-rallar-volatile-limits.ts';

export interface ConfigureBlackBoxRallarConnectionInput {
    readonly rallar: BlackBoxBrowserRallarRuntimeDependency;
    readonly diagnostics: BlackBoxRallarRuntimeDiagnostics;
    readonly volatileLimits: BlackBoxRallarVolatileLimits;
    readonly publicationLimits: BlackBoxRallarPublicationLimits;
    readonly orderedTrackRate: BlackBoxRallarOrderedTrackRate;
    readonly config: BlackBoxRallarConnectionConfig;
    readonly connectionState: BlackBoxRallarConnectionState;
}

export interface ConfiguredBlackBoxRallarConnection {
    readonly defaults: RallarDefaults | undefined;
    readonly almDiagnostics: RallarBlackBoxAlmDiagnostics;
}

/**
 * An unscoped connection inherits no application defaults. Explicit host capture settings independently carry
 * diagnostics ports; omission carries neither. Volatile and publication limits and the ordered track rate reach only the
 * session initialised next.
 */
export function configureBlackBoxRallarConnection(
    input: ConfigureBlackBoxRallarConnectionInput
): ConfiguredBlackBoxRallarConnection {
    const { rallar, diagnostics, volatileLimits, publicationLimits, orderedTrackRate, config, connectionState } = input;
    const almDiagnostics = config.rallar.almDiagnostics ?? true;
    if (rallar.status() !== 'idle') {
        const current = connectionState.verifiedConfiguration();
        const applied = current?.diagnosticsPorts === undefined && toBlackBoxRallarDefaults(config) !== undefined
            ? undefined
            : current?.almDiagnostics;
        const rejection = toAlmRecordingCompatibilityRejection(applied, almDiagnostics);
        if (rejection) {
            throw rejection;
        }
        if (current) {
            assertHostRtcCaptureCompatible(rallar, config);
            return { defaults: current.defaults, almDiagnostics: current.almDiagnostics };
        }
    }
    const diagnosticsPorts = Object.freeze(
        createBlackBoxRallarDiagnosticsPorts(diagnostics, rallar.diagnostics, almDiagnostics)
    );
    setBrowserStateReadDiagnosticsSink(createBlackBoxRallarStateReadSink(diagnostics));
    rallar.configure({ apiBaseUrl: config.rallar.apiBaseUrl });
    const defaults = toBlackBoxRallarDefaults(config);
    rallar.setDefaults(defaults === undefined ? undefined : { ...defaults, diagnosticsPorts });
    volatileLimits.set(config);
    publicationLimits.set(config);
    orderedTrackRate.set(config);
    connectionState.recordConfiguration({
        config,
        defaults,
        almDiagnostics,
        diagnosticsPorts: defaults === undefined ? undefined : diagnosticsPorts
    });
    return { defaults, almDiagnostics };
}

/** A live or pending middleware keeps its original ports until an explicit lifecycle boundary. */
function toAlmRecordingCompatibilityRejection(
    current: RallarBlackBoxAlmDiagnostics | undefined,
    requested: RallarBlackBoxAlmDiagnostics
): Error | undefined {
    if (current === undefined) {
        return new Error(
            'ALM recording policy is unverified for the active SDK connection; close and reinitialize before configuring.'
        );
    }
    return current === requested
        ? undefined
        : new Error(
            'ALM recording policy differs from the active SDK connection; close and reinitialize before changing it.'
        );
}

/** Host defaults are immutable for this middleware too; RUN, step and recipe retain canonical precedence. */
function assertHostRtcCaptureCompatible(
    rallar: BlackBoxBrowserRallarRuntimeDependency,
    config: BlackBoxRallarConnectionConfig
): void {
    const host = config.rallar.rtc?.captureMode;
    if (host === undefined) {
        return;
    }
    const currentReceipt = rallar.rtcCapture();
    const compatibility = checkRtcCaptureCompatibility({
        requested: resolveRtcCaptureConfiguration({
            host,
            run: config.rallar.rtcCaptureContext?.run,
            step: config.rallar.rtcCaptureMode,
            recipe: config.rallar.rtcCaptureContext?.recipe,
            sinkAvailable: true
        }),
        current: currentReceipt?.configuration,
        currentReceipt
    });
    if (compatibility.left) {
        throw compatibility.left;
    }
}
