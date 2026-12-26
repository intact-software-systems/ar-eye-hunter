import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { decodeDistributedRunManifest, toDistributedRunManifestValidationText } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';

import { materializeHetznerRunManifest } from '../../../scripts/hosted-rallar/actions/materialize-hetzner-run-manifest.mjs';

/** What a hosted run asks the materializer for beside the committed manifest. */
export interface HetznerManifestTestMaterializationInput {
    /** The committed manifest's path from the repository root. */
    readonly filePath: string;
    readonly agentSource: string;
    readonly operatorPhase: string;
    /** Empty for a run in the manifest's own room. */
    readonly roomId: string;
    /** The run's principals file, absent for a run that names none. */
    readonly principalsText: string | undefined;
}

/** The same, of a manifest given as text. */
export interface HetznerManifestTextMaterializationInput extends Omit<HetznerManifestTestMaterializationInput, 'filePath'> {
    readonly sourceText: string;
    /** Empty, as the workspace below, for a run in the manifest's own. */
    readonly applicationId: string;
    readonly workspaceId: string;
}

export interface HetznerManifestTestMaterialization {
    readonly outcome: Awaited<ReturnType<typeof materializeHetznerRunManifest>>;
    /** The text written to each path, the manifest's and the record's, once each write is renamed into place. */
    readonly writtenTextByPath: ReadonlyMap<string, string>;
}

export const MATERIALIZED_MANIFEST_PATH = 'out/manifest.json';

const repoRoot = path.resolve(__dirname, '../../..');
const PRINCIPALS_PATH = 'principals.json';

/** The committed manifest materialized for a hosted run, its writes kept in memory. */
export async function materializeCommittedHetznerManifest(
    input: HetznerManifestTestMaterializationInput
): Promise<HetznerManifestTestMaterialization> {
    const { filePath, ...run } = input;
    return materializeHetznerManifestText({
        ...run,
        sourceText: await readFile(path.join(repoRoot, filePath), 'utf8'),
        applicationId: '',
        workspaceId: ''
    });
}

export async function materializeHetznerManifestText(
    input: HetznerManifestTextMaterializationInput
): Promise<HetznerManifestTestMaterialization> {
    const temporaryText = new Map<string, string>();
    const writtenTextByPath = new Map<string, string>();
    const outcome = await materializeHetznerRunManifest({
        sourcePath: 'source.json',
        outputPath: MATERIALIZED_MANIFEST_PATH,
        recordOutputPath: 'out/record.json',
        agentSource: input.agentSource,
        operatorPhase: input.operatorPhase,
        controlRunId: 'materialization-test-control',
        distributedRunId: 'materialization-test-distributed',
        repository: 'intact-software-systems/ar-eye-hunter',
        workflowRunId: 'materialization-test-workflow',
        workflowRunAttempt: '1',
        applicationId: input.applicationId,
        workspaceId: input.workspaceId,
        roomId: input.roomId,
        principalsPath: input.principalsText === undefined ? undefined : PRINCIPALS_PATH
    }, {
        readSourceText: async (filePath) => filePath === PRINCIPALS_PATH ? input.principalsText! : input.sourceText,
        output: {
            mkdir: async () => {},
            writeFile: async (filePath, contents) => {
                temporaryText.set(filePath, contents);
            },
            rename: async (source, destination) => {
                writtenTextByPath.set(destination, temporaryText.get(source)!);
            },
            removeTemporary: async () => {},
            temporaryIdentity: () => 'test'
        }
    });
    return { outcome, writtenTextByPath };
}

export function toDecodedHetznerManifest(text: string): RallarBlackBoxDistributedRunManifest {
    return decodeDistributedRunManifest(JSON.parse(text)).fold((issues) => {
        throw new Error(toDistributedRunManifestValidationText(issues));
    }, (manifest) => manifest);
}
