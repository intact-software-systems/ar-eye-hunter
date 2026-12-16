import { Either } from '@shared/resilience/Either.ts';

import { hasSoloDesign, soloDesignNotice } from '../world/solo-design.ts';
import { compressFile } from '../world/storage/compressed-file.ts';
import { isVersion, type LibraryVersion } from './library-version.ts';
import { sealCopy, unsealCopy } from './private-copy.ts';
import {
    compressedLimit,
    computeVersionSync,
    tooLarge
} from './version-sync.ts';

export type CloudDocument = { readonly kind: 'principal'; readonly principalId: string; } | {
    readonly kind: 'app';
    readonly documentId: string;
};
export interface CloudStorage {
    read(document: CloudDocument): Promise<Record<string, string>>;
    append(document: CloudDocument, id: string, value: string): Promise<boolean>;
}

const interrupted = 'Sync interrupted. Your local versions are safe. Retry sync.';
export class CloudLibrary {
    private enabled = false;
    private closed = false;
    private readonly storage: CloudStorage;
    private readonly document: CloudDocument;
    constructor(storage: CloudStorage, principal: string) {
        this.storage = storage;
        this.document = { kind: 'principal', principalId: principal };
    }
    enable() {
        this.enabled = true;
    }
    close() {
        this.closed = true;
    }
    async sync(local: readonly LibraryVersion[]): Promise<Either<string, LibraryVersion[]>> {
        if (!this.enabled || this.closed) {
            return Either.ofLeft('Enable account sync first.');
        }
        try {
            const remote = await this.storage.read(this.document);
            const result = await computeVersionSync(remote, local);
            if (!result.right) {
                return Either.ofLeft(result.left!);
            }
            for (const [id, compressed] of result.right.writes) {
                if (this.closed || !await this.storage.append(this.document, id, compressed)) {
                    return Either.ofLeft(interrupted);
                }
            }
            if (this.closed) {
                return Either.ofLeft(interrupted);
            }
            if (!result.right.writes.size) {
                return Either.ofRight(result.right.versions);
            }
            const latest = await this.storage.read(this.document);
            const confirmed = await computeVersionSync(latest, local);
            if (this.closed || !confirmed.right || confirmed.right.writes.size) {
                return Either.ofLeft(interrupted);
            }
            return Either.ofRight(confirmed.right.versions);
        }
        catch {
            return Either.ofLeft(interrupted);
        }
    }
    async share(entry: LibraryVersion): Promise<Either<string, string>> {
        if (this.closed || !isVersion(entry)) {
            return Either.ofLeft('Choose a valid version.');
        }
        if (hasSoloDesign(entry.world)) {
            return Either.ofLeft(soloDesignNotice);
        }
        try {
            const compressed = await compressFile(JSON.stringify({ ...entry, parent: '', folder: 'Shared' }));
            if (compressed.length > compressedLimit) {
                return Either.ofLeft(tooLarge);
            }
            const sealed = await sealCopy(compressed, crypto);
            if (
                this.closed ||
                !await this.storage.append({ kind: 'app', documentId: sealed.documentId }, 'copy', sealed.ciphertext) ||
                this.closed
            ) {
                return Either.ofLeft(interrupted);
            }
            return Either.ofRight(sealed.code);
        }
        catch {
            return Either.ofLeft('Could not share. Check the connection and try again.');
        }
    }
    async preview(code: string): Promise<Either<string, LibraryVersion>> {
        if (this.closed || !/^[-_a-zA-Z0-9]{24}\.[-_a-zA-Z0-9]{43}$/.test(code)) {
            return Either.ofLeft('Invalid private code.');
        }
        try {
            const packet = await this.storage.read({ kind: 'app', documentId: code.split('.')[0] });
            if (Object.keys(packet).length !== 1 || !packet.copy) {
                return Either.ofLeft('Copy not found.');
            }
            const entry = await unsealCopy(code, packet.copy);
            if (entry.right && hasSoloDesign(entry.right.world)) {
                return Either.ofLeft(soloDesignNotice);
            }
            return this.closed ? Either.ofLeft(interrupted) : entry;
        }
        catch {
            return Either.ofLeft('Could not open this private copy.');
        }
    }
}
