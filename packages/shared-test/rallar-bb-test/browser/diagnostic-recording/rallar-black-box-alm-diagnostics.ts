/**
 * What a page records of its ALM diagnostics. `true`: every one, several for each message. `false`: none. `admissions`:
 * only what its admission said of each copy that reached it, every copy whatever the outcome. So under `admissions`, as
 * under `true`, a copy with no row did not reach the page's admission.
 */
export type RallarBlackBoxAlmDiagnostics = boolean | 'admissions';

export const RALLAR_BLACK_BOX_ALM_DIAGNOSTICS: readonly RallarBlackBoxAlmDiagnostics[] = [true, false, 'admissions'];

/** `undefined` for a value that is none of them. */
export function decodeRallarBlackBoxAlmDiagnostics(value: unknown): RallarBlackBoxAlmDiagnostics | undefined {
    return RALLAR_BLACK_BOX_ALM_DIAGNOSTICS.find((almDiagnostics) => almDiagnostics === value);
}
