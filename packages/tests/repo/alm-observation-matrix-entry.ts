import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';

/** One leg of the full scope's matrix, in the Release Gate and in the observation: a carrier and its family list. */
export interface AlmObservationMatrixEntry {
    readonly carrier: AlmConformanceCarrier;
    readonly families: string;
}

/** The `matrix.*` values a leg evaluates its expressions against. */
export function toAlmObservationMatrixValues(entry: AlmObservationMatrixEntry): Readonly<Record<string, string>> {
    return { 'matrix.carrier': entry.carrier, 'matrix.families': entry.families };
}
