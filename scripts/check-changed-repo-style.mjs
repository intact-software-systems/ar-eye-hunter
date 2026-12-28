#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import {
    boundaryUnknownMagnitude,
    compareFindingMagnitudeDescending,
    findingMagnitude,
    matchesBaseMagnitude
} from './repo-style-check/finding-magnitude.mjs';
import { navigationClassifications, scanNavigationProject } from './repo-style-check/navigation-rules.mjs';
import { readRevisionSources } from './repo-style-check/read-revision-sources.mjs';
import {
    collectProductionSources,
    isProductionCodeFile,
    isTestEnforcedFinding,
    isTestSourceFile,
    scanProductionSources
} from './repo-style-check/repository-scan.mjs';
import { isReviewedDisposition } from './repo-style-check/reviewed-dispositions.mjs';
import { readStructuralLineageMap, StructuralLineageValidationError } from './repo-style-check/structural-lineage.mjs';

const worktreeTarget = 'WORKTREE';
const [baseReference, targetReference = worktreeTarget] = process.argv.slice(2);
const scanOptions = Object.freeze({
    layoutOnly: false,
    layoutDetails: true,
    constructionDetails: false,
    outputContracts: true,
    objectInterfaces: true,
    // Gate flip: the cognitive metrics are the failing signal, with the
    // tolerance bands owned by finding-magnitude.mjs; file.length remains only
    // as the 1,200-line navigation backstop after the data-literal discount.
    cognitiveMetrics: true
});

const touchedEnforcedRuleIds = new Set([
    'boundary.unknown',
    'construction.forward-capture'
]);

async function main() {
    if (baseReference === undefined) {
        failUsage('A base reference is required.');
        return;
    }

    const repoRoot = runGit(['rev-parse', '--show-toplevel']).trim();
    const baseCommit = readCommit(baseReference, 'base');
    if (baseCommit === undefined) {
        return;
    }
    const headCommit = runGit(['rev-parse', 'HEAD']).trim();
    const targetCommit = targetReference === worktreeTarget ? headCommit : readCommit(targetReference, 'target');
    if (targetCommit === undefined) {
        return;
    }
    if (targetReference !== worktreeTarget && targetCommit !== headCommit) {
        failUsage('The explicit target must resolve to the currently checked-out HEAD.');
        return;
    }

    const mergeBase = runGit(['merge-base', baseCommit, targetCommit]).trim();
    const comparisonSources = await readComparisonSources({
        repoRoot,
        mergeBase,
        targetReference,
        targetCommit
    });
    printChangedFindings({
        repoRoot,
        mergeBase,
        targetReference,
        newFindings: computeChangedFindings(repoRoot, comparisonSources)
    });
}

function computeChangedFindings(repoRoot, comparisonSources) {
    const {
        changes,
        renameByTargetPath,
        structuralLineageByTargetPath,
        governedTargetSources,
        baseSources
    } = comparisonSources;
    const navigationProductChanged = changes.some((change) =>
        [change.source, change.target]
            .filter(Boolean)
            .some((file) => isNavigationProductSource(repoRoot, path.join(repoRoot, file)))
    );
    const navigationFindings = navigationProductChanged
        ? scanChangedNavigationFindings(repoRoot, comparisonSources)
        : { base: [], target: [] };
    const comparedPaths = new Set(
        changes.flatMap((change) => [change.source, change.target])
            .concat([...structuralLineageByTargetPath].flat())
    );
    const baseFindings = [
        ...scanComparedSources(repoRoot, baseSources, comparedPaths),
        ...navigationFindings.base
    ];
    const targetFindings = [
        ...scanComparedSources(repoRoot, governedTargetSources, comparedPaths),
        ...navigationFindings.target
    ];
    const logicalSourceByTargetPath = new Map([
        ...renameByTargetPath,
        ...structuralLineageByTargetPath
    ]);
    const newFindings = retainTouchedEnforcedFindings({
        repoRoot,
        changes,
        lineageTargetPaths: new Set(structuralLineageByTargetPath.keys()),
        targetFindings,
        newFindings: subtractExistingFindings({
            repoRoot,
            baseFindings,
            targetFindings,
            structuralLineageSourcePaths: new Set(structuralLineageByTargetPath.values()),
            logicalSourceByTargetPath
        })
    });

    return newFindings.filter((finding) => isUnreviewedFinding(repoRoot, finding, targetFindings));
}

function isUnreviewedFinding(repoRoot, finding, targetFindings) {
    if (finding.ruleId !== 'boundary.unknown') {
        return !isReviewedDisposition(repoRoot, finding);
    }
    const ownerTotal = targetFindings
        .filter((target) =>
            target.ruleId === finding.ruleId && target.file === finding.file &&
            target.symbol === finding.symbol
        )
        .reduce((count, target) => count + boundaryUnknownMagnitude(target), 0);
    return !isReviewedDisposition(repoRoot, { ...finding, affectedCount: ownerTotal });
}

/** A file with the same path and text on both sides has the same findings on both, and they cancel: it is not scanned. */
function scanComparedSources(repoRoot, sources, comparedPaths) {
    const comparedSources = sources.filter(({ file }) => comparedPaths.has(toRelativePath(repoRoot, file)));
    return toEnforcedFindings(
        scanProductionSources({ repoRoot, sources: comparedSources, layoutSources: sources, options: scanOptions })
            .findings
    );
}

const isGovernedSourceFile = (file) => isProductionCodeFile(file) || isTestSourceFile(file);

// Both sides of the comparison are filtered, so a rule that is not yet enforced on tests never
// enters the base or the target set and cannot register as new or worsened.
const toEnforcedFindings = (findings) => findings.filter((entry) => isTestEnforcedFinding(entry.file, entry.ruleId));

/**
 * The base is read only to recognize findings the target still has. A scan that starts from the files of those
 * findings can miss one that another file leads to, but reports none that the full scan does not. So when it
 * recognizes them all the full scan, which takes minutes, has nothing to add.
 */
function scanChangedNavigationFindings(repoRoot, comparisonSources) {
    const { baseSources, governedTargetSources, renameByTargetPath, structuralLineageByTargetPath } = comparisonSources;
    const target = scanHighConfidenceNavigationFindings(repoRoot, governedTargetSources);
    if (target.length === 0) {
        return { base: [], target };
    }
    const logicalSourceByTargetPath = new Map([...renameByTargetPath, ...structuralLineageByTargetPath]);
    const scanRoots = target.map((finding) =>
        path.join(repoRoot, findingLogicalPath(repoRoot, finding, logicalSourceByTargetPath))
    );
    const nearbyBase = scanHighConfidenceNavigationFindings(repoRoot, baseSources, scanRoots);
    const unrecognized = subtractExistingFindings({
        repoRoot,
        baseFindings: nearbyBase,
        targetFindings: target,
        structuralLineageSourcePaths: new Set(structuralLineageByTargetPath.values()),
        logicalSourceByTargetPath
    });
    const base = unrecognized.length === 0
        ? nearbyBase
        : scanHighConfidenceNavigationFindings(repoRoot, baseSources);
    return { base, target };
}

function scanHighConfidenceNavigationFindings(repoRoot, sources, scanRoots) {
    const productionSources = sources.filter(({ file }) => isNavigationProductSource(repoRoot, file));
    return scanNavigationProject({ repoRoot, sources: productionSources, scanRoots }).findings.filter(
        (finding) => finding.classification === navigationClassifications.highConfidenceFinding
    );
}

function isNavigationProductSource(repoRoot, file) {
    const relativeFile = toRelativePath(repoRoot, file);
    return isProductionCodeFile(file) &&
        (relativeFile.startsWith('apps/') || relativeFile.startsWith('packages/'));
}

function parseNameStatus(source) {
    return source
        .split('\n')
        .filter(Boolean)
        .map((line) => {
            const [status, firstPath, secondPath] = line.split('\t');
            const kind = status[0];
            if (kind === 'R' || kind === 'C') {
                return { kind, source: firstPath, target: secondPath };
            }
            return {
                kind,
                source: kind === 'A' ? undefined : firstPath,
                target: kind === 'D' ? undefined : firstPath
            };
        });
}

function subtractExistingFindings(input) {
    const { newFindings, regularTargetFindings } = computeStructuralBoundaryFindings(input);
    const newFindingSet = new Set(newFindings);
    const baseMagnitudesByKey = groupFindingMagnitudes(input.repoRoot, input.baseFindings, new Map());
    const baseUnknownTotals = boundaryUnknownTotalByPath(
        input.repoRoot,
        input.baseFindings,
        new Map()
    );
    const targetUnknownTotals = boundaryUnknownTotalByPath(
        input.repoRoot,
        input.targetFindings,
        input.logicalSourceByTargetPath
    );
    const targetFindingsByKey = groupFindings(
        input.repoRoot,
        regularTargetFindings,
        input.logicalSourceByTargetPath
    );
    for (const [key, findings] of targetFindingsByKey) {
        const baseMagnitudes = baseMagnitudesByKey.get(key) ?? [];
        for (const finding of findings.toSorted(compareFindingMagnitudeDescending)) {
            if (
                boundaryUnknownStayedWithinBase({
                    finding,
                    repoRoot: input.repoRoot,
                    logicalSourceByTargetPath: input.logicalSourceByTargetPath,
                    baseUnknownTotals,
                    targetUnknownTotals
                })
            ) {
                continue;
            }
            const targetMagnitude = findingMagnitude(finding);
            const matchIndex = baseMagnitudes.findIndex((baseMagnitude) =>
                matchesBaseMagnitude(finding.ruleId, baseMagnitude, targetMagnitude)
            );
            if (matchIndex < 0) {
                newFindingSet.add(finding);
                continue;
            }
            baseMagnitudes.splice(matchIndex, 1);
        }
    }
    return input.targetFindings.filter((finding) => newFindingSet.has(finding));
}

function computeStructuralBoundaryFindings(input) {
    const newFindings = [];
    const baseBoundaryCapacityByPath = groupStructuralBoundaryCapacity({
        repoRoot: input.repoRoot,
        findings: input.baseFindings,
        structuralLineageSourcePaths: input.structuralLineageSourcePaths,
        logicalSourceByTargetPath: new Map()
    });
    const regularTargetFindings = [];
    for (const finding of input.targetFindings) {
        const logicalPath = findingLogicalPath(
            input.repoRoot,
            finding,
            input.logicalSourceByTargetPath
        );
        if (
            finding.ruleId !== 'boundary.unknown' ||
            !input.structuralLineageSourcePaths.has(logicalPath)
        ) {
            regularTargetFindings.push(finding);
            continue;
        }
        const targetMagnitude = boundaryUnknownMagnitude(finding);
        const baseCapacity = baseBoundaryCapacityByPath.get(logicalPath) ?? 0;
        if (baseCapacity < targetMagnitude) {
            newFindings.push(finding);
            continue;
        }
        baseBoundaryCapacityByPath.set(logicalPath, baseCapacity - targetMagnitude);
    }

    return { newFindings, regularTargetFindings };
}

function groupStructuralBoundaryCapacity(input) {
    const capacityByPath = new Map();
    for (const finding of input.findings) {
        const logicalPath = findingLogicalPath(
            input.repoRoot,
            finding,
            input.logicalSourceByTargetPath
        );
        if (
            finding.ruleId === 'boundary.unknown' &&
            input.structuralLineageSourcePaths.has(logicalPath)
        ) {
            const capacity = capacityByPath.get(logicalPath) ?? 0;
            capacityByPath.set(logicalPath, capacity + boundaryUnknownMagnitude(finding));
        }
    }
    return capacityByPath;
}

function findingKey(repoRoot, finding, logicalSourceByTargetPath) {
    const logicalPath = findingLogicalPath(repoRoot, finding, logicalSourceByTargetPath);
    return [logicalPath, finding.ruleId, findingVariant(finding)].join('\0');
}

function findingLogicalPath(repoRoot, finding, logicalSourceByTargetPath) {
    const targetPath = toRelativePath(repoRoot, finding.file);
    return finding.ruleId.startsWith('layout.')
        ? targetPath
        : (logicalSourceByTargetPath.get(targetPath) ?? targetPath);
}

function groupFindingMagnitudes(repoRoot, findings, renameByTargetPath) {
    const magnitudesByKey = new Map();
    for (const finding of findings) {
        const key = findingKey(repoRoot, finding, renameByTargetPath);
        const magnitudes = magnitudesByKey.get(key) ?? [];
        magnitudes.push(findingMagnitude(finding));
        magnitudes.sort((left, right) => right - left);
        magnitudesByKey.set(key, magnitudes);
    }
    return magnitudesByKey;
}

function groupFindings(repoRoot, findings, renameByTargetPath) {
    const findingsByKey = new Map();
    for (const finding of findings) {
        const key = findingKey(repoRoot, finding, renameByTargetPath);
        const grouped = findingsByKey.get(key) ?? [];
        grouped.push(finding);
        findingsByKey.set(key, grouped);
    }
    return findingsByKey;
}

function findingVariant(finding) {
    if (finding.ruleId === 'layout.feature-prefix-cluster') {
        const prefixMatch = /prefix '([^']+)' appears/u.exec(finding.message);
        return prefixMatch === null ? finding.message : `prefix:${prefixMatch[1]}`;
    }
    if (finding.ruleId === 'boundary.unknown') {
        const kind = finding.message.startsWith('... and ') ? 'summary' : 'detail';
        return `${kind}:${finding.symbol ?? ''}`;
    }
    return finding.message.startsWith('... and ') ? 'summary' : 'detail';
}

function retainTouchedEnforcedFindings(input) {
    const touchedPaths = new Set(
        input.changes.map((change) => change.target).filter((target) => target !== undefined)
    );
    const retained = [...input.newFindings];
    const included = new Set(input.newFindings);
    for (const finding of input.targetFindings) {
        if (included.has(finding) || !touchedEnforcedRuleIds.has(finding.ruleId)) {
            continue;
        }
        const relativePath = toRelativePath(input.repoRoot, finding.file);
        if (!touchedPaths.has(relativePath) || input.lineageTargetPaths.has(relativePath)) {
            continue;
        }
        included.add(finding);
        retained.push(finding);
    }
    return retained;
}

function boundaryUnknownTotalByPath(repoRoot, findings, logicalSourceByTargetPath) {
    const totals = new Map();
    for (const finding of findings) {
        if (finding.ruleId !== 'boundary.unknown') {
            continue;
        }
        const logicalPath = findingLogicalPath(repoRoot, finding, logicalSourceByTargetPath);
        totals.set(logicalPath, (totals.get(logicalPath) ?? 0) + boundaryUnknownMagnitude(finding));
    }
    return totals;
}

function boundaryUnknownStayedWithinBase(input) {
    if (input.finding.ruleId !== 'boundary.unknown') {
        return false;
    }
    const logicalPath = findingLogicalPath(
        input.repoRoot,
        input.finding,
        input.logicalSourceByTargetPath
    );
    const baseTotal = input.baseUnknownTotals.get(logicalPath) ?? 0;
    const targetTotal = input.targetUnknownTotals.get(logicalPath) ?? 0;
    return targetTotal <= baseTotal;
}

function toRelativePath(repoRoot, file) {
    return path.relative(repoRoot, file).split(path.sep).join('/');
}

function toRenameMap(changes) {
    return new Map(
        changes.filter((change) => change.kind === 'R').map((change) => [change.target, change.source])
    );
}

async function readComparisonSources({ repoRoot, mergeBase, targetReference, targetCommit }) {
    const changes = readChanges(mergeBase, targetReference, repoRoot);
    const renameByTargetPath = toRenameMap(changes);
    const structuralLineageByTargetPath = readStructuralLineageMap({
        repoRoot,
        mergeBase,
        targetReference,
        targetCommit,
        renameByTargetPath
    });
    const governedTargetSources = targetReference === worktreeTarget
        ? await collectProductionSources([repoRoot], { includeTests: true })
        : readRevisionSources({
            cwd: process.cwd(),
            repoRoot,
            revision: targetCommit,
            isGovernedSourceFile
        });
    const baseSources = readBaseSources({
        repoRoot,
        mergeBase,
        targetSources: governedTargetSources,
        changes
    });
    return {
        changes,
        renameByTargetPath,
        structuralLineageByTargetPath,
        governedTargetSources,
        baseSources
    };
}

function readChanges(mergeBase, targetReference, repoRoot) {
    const args = ['diff', '--name-status', '--find-renames', mergeBase];
    if (targetReference !== worktreeTarget) {
        args.push(targetReference);
    }
    const changes = parseNameStatus(runGit(args));
    if (targetReference === worktreeTarget) {
        const untracked = runGit(['ls-files', '--others', '--exclude-standard'])
            .split('\n')
            .filter(Boolean);
        changes.push(...untracked.map((file) => ({ kind: 'A', source: undefined, target: file })));
    }
    return changes.filter((change) =>
        [change.source, change.target]
            .filter(Boolean)
            .some((file) => isGovernedSourceFile(path.join(repoRoot, file)))
    );
}

function readBaseSources(input) {
    const sourceByPath = new Map(
        input.targetSources.map((source) => [toRelativePath(input.repoRoot, source.file), source])
    );
    for (const change of input.changes) {
        if (change.target !== undefined && change.kind !== 'M' && change.kind !== 'T') {
            sourceByPath.delete(change.target);
        }
        if (change.source === undefined) {
            continue;
        }
        const baseSource = readRevisionFile(input.mergeBase, change.source);
        if (
            baseSource !== undefined &&
            isGovernedSourceFile(path.join(input.repoRoot, change.source))
        ) {
            sourceByPath.set(change.source, {
                file: path.join(input.repoRoot, change.source),
                raw: baseSource
            });
        }
    }
    return [...sourceByPath.values()].sort((left, right) => left.file.localeCompare(right.file));
}

function readRevisionFile(revision, file) {
    const result = runGitResult(['show', `${revision}:${file}`]);
    return result.status === 0 ? result.stdout : undefined;
}

function readCommit(reference, role) {
    const result = runGitResult(['rev-parse', '--verify', `${reference}^{commit}`]);
    if (result.status === 0) {
        return result.stdout.trim();
    }
    console.error(`Could not resolve ${role} reference: ${reference}`);
    process.exitCode = 2;
    return undefined;
}

function runGit(args) {
    const result = runGitResult(args);
    if (result.status !== 0) {
        throw new Error(result.stderr.trim() || `git ${args.join(' ')} failed`);
    }
    return result.stdout;
}

function runGitResult(args) {
    return spawnSync('git', args, { encoding: 'utf8' });
}

function printChangedFindings(result) {
    if (result.newFindings.length === 0) {
        console.log(
            `PASS: no new repository style findings ` +
                `(${result.mergeBase} -> ${result.targetReference}).`
        );
        return;
    }

    console.log(
        `FAIL: ${result.newFindings.length} new or worsened repository style finding` +
            `${result.newFindings.length === 1 ? '' : 's'} ` +
            `(${result.mergeBase} -> ${result.targetReference}):`
    );
    for (const finding of result.newFindings) {
        console.log(`${toRelativePath(result.repoRoot, finding.file)} [${finding.ruleId}]`);
        console.log(`  ${finding.message}`);
    }
    process.exitCode = 1;
}

function failUsage(message) {
    console.error(message);
    console.error('Usage: node scripts/check-changed-repo-style.mjs <base-ref> [HEAD|WORKTREE]');
    process.exitCode = 2;
}

main().catch((error) => {
    if (error instanceof StructuralLineageValidationError) {
        console.error(error.message);
    }
    else {
        console.error('changed repository style check failed:', error.message);
    }
    process.exitCode = 2;
});
