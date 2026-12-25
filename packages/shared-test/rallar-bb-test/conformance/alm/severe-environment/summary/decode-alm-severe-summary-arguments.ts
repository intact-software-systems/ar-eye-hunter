import { Either } from '@shared/resilience/Either.ts';

import { ALM_CONFORMANCE_CARRIERS } from '../../alm-conformance-carriers.ts';
import { ALM_SEVERE_CONDITION_NAMES } from '../create-alm-severe-conditions.ts';
import type { AlmSevereAskedRuns, AlmSevereSummarySideInput } from './compute-alm-severe-summary.ts';

export interface AlmSevereSummaryArguments {
    readonly outputDirectory: string;
    readonly sides: readonly AlmSevereSummarySideArguments[];
}

export interface AlmSevereSummarySideArguments extends Pick<AlmSevereSummarySideInput, 'side' | 'asked'> {
    readonly filePaths: readonly string[];
}

interface SideWords {
    readonly side: string;
    /** The options and paths after the side's name, in order. */
    readonly words: readonly string[];
}

export const ALM_SEVERE_SUMMARY_USAGE =
    '--output-dir <directory> [--side <name>] --asked <condition>/<carrier>=<runs> ... <run file> ... [--side <name> ...]';

/**
 * What follows a `--side` up to the next is that side's. A comparison states both of its sides; without any the files
 * are one side, whose runs are to be of one branch commit.
 */
export function decodeAlmSevereSummaryArguments(
    words: readonly string[]
): Either<readonly string[], AlmSevereSummaryArguments> {
    const place = words.indexOf('--output-dir');
    const outputDirectory = place === -1 ? undefined : words.at(place + 1);
    if (outputDirectory === undefined) {
        return Either.ofLeft(['--output-dir names no directory']);
    }
    const sides = toSides(words.toSpliced(place, 2)).map(decodeSide);
    const names = sides.flatMap(({ right }) => right?.side ?? []);
    const issues = [
        ...sides.flatMap(({ left }) => left ?? []),
        ...(sides.length > 1 && (new Set(names).size < names.length || names.includes(''))
            ? ['each side of a comparison needs a name of its own, before its runs']
            : []),
        ...(sides.length > 2 ? ['a comparison has two sides'] : [])
    ];
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight({ outputDirectory, sides: sides.flatMap(({ right }) => right ?? []) });
}

function toSides(words: readonly string[]): readonly SideWords[] {
    const starts = words.flatMap((word, index) => word === '--side' ? [index] : []);
    const [firstStart = words.length] = starts;
    return [
        ...(firstStart > 0 || starts.length === 0 ? [{ side: '', words: words.slice(0, firstStart) }] : []),
        ...starts.map((start, index) => ({
            side: words.at(start + 1) ?? '',
            words: words.slice(start + 2, starts.at(index + 1) ?? words.length)
        }))
    ];
}

function decodeSide({ side, words }: SideWords): Either<readonly string[], AlmSevereSummarySideArguments> {
    const isAsked = (index: number): boolean => words.at(index) === '--asked';
    const asked = words.flatMap((_, index) => isAsked(index) ? [decodeAsked(words.at(index + 1) ?? '')] : []);
    const others = words.filter((_, index) => !isAsked(index) && (index === 0 || !isAsked(index - 1)));
    const issues = [
        ...asked.flatMap(({ left }) => left === undefined ? [] : [left]),
        ...others.filter((word) => word.startsWith('--')).map((word) => `${word} is no option`)
    ];
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight({ side, asked: asked.flatMap(({ right }) => right ?? []), filePaths: others });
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
