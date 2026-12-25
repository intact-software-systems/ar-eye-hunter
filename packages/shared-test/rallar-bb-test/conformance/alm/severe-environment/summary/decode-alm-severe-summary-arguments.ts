import { Either } from '@shared/resilience/Either.ts';

import { ALM_CONFORMANCE_CARRIERS } from '../../alm-conformance-carriers.ts';
import { ALM_SEVERE_CONDITION_NAMES } from '../create-alm-severe-conditions.ts';
import type { AlmSevereAskedRuns, ComputeAlmSevereSummaryInput } from './compute-alm-severe-summary.ts';

export interface AlmSevereSummaryArguments extends Pick<ComputeAlmSevereSummaryInput, 'asked'> {
    readonly outputDirectory: string;
    readonly filePaths: readonly string[];
}

export const ALM_SEVERE_SUMMARY_USAGE =
    '--output-dir <directory> --asked <condition>/<carrier>=<runs> ... <run file> ...';

export function decodeAlmSevereSummaryArguments(
    words: readonly string[]
): Either<readonly string[], AlmSevereSummaryArguments> {
    const place = words.indexOf('--output-dir');
    const outputDirectory = place === -1 ? undefined : words.at(place + 1);
    if (outputDirectory === undefined) {
        return Either.ofLeft(['--output-dir names no directory']);
    }
    const others = words.toSpliced(place, 2);
    const isAsked = (index: number): boolean => others.at(index) === '--asked';
    const asked = others.flatMap((_, index) => isAsked(index) ? [decodeAsked(others.at(index + 1) ?? '')] : []);
    const filePaths = others.filter((_, index) => !isAsked(index) && (index === 0 || !isAsked(index - 1)));
    const issues = [
        ...asked.flatMap(({ left }) => left === undefined ? [] : [left]),
        ...filePaths.filter((word) => word.startsWith('--')).map((word) => `${word} is no option`)
    ];
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight({ outputDirectory, asked: asked.flatMap(({ right }) => right ?? []), filePaths });
}

function decodeAsked(text: string): Either<string, AlmSevereAskedRuns> {
    const [, conditionText, carrierText, runsText] = /^([^/]*)\/([^=]*)=(\d+)$/.exec(text) ?? [];
    const condition = ALM_SEVERE_CONDITION_NAMES.find((name) => name === conditionText);
    const carrier = ALM_CONFORMANCE_CARRIERS.find((name) => name === carrierText);
    return condition === undefined || carrier === undefined
        ? Either.ofLeft(
            `--asked ${text} is not accepted: it is <condition>/<carrier>=<runs>, with a condition of ` +
                `${ALM_SEVERE_CONDITION_NAMES.join(', ')} and a carrier of ${ALM_CONFORMANCE_CARRIERS.join(', ')}`
        )
        : Either.ofRight({ condition, carrier, runs: Number(runsText) });
}
