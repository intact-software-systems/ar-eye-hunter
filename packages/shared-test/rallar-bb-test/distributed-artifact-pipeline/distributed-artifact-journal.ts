import type {
    ParsedDistributedArtifactJsonlFile,
    ParsedDistributedArtifactJsonlRow
} from '../distributed-artifact-pipeline.ts';

// A loose .jsonl file can also be one pretty-printed object. Retain its
// original spelling until a second value rules out that interpretation.
class SingleObject {
    private depth = 0;
    private quoted = false;
    private escaped = false;
    private started = false;
    firstLine = 1;

    get complete(): boolean {
        return this.started && this.depth === 0;
    }

    accepts(chunk: string): boolean {
        for (const character of chunk) {
            if (!this.started || this.complete) {
                if (character === ' ' || character === '\t' || character === '\n' || character === '\r') {
                    if (!this.started && character === '\n') {
                        this.firstLine++;
                    }
                    continue;
                }
                if (this.started || character !== '{') {
                    return false;
                }
                this.started = true;
            }
            if (this.quoted) {
                if (this.escaped) {
                    this.escaped = false;
                }
                else if (character === '\\') {
                    this.escaped = true;
                }
                else if (character === '"') {
                    this.quoted = false;
                }
            }
            else if (character === '"') {
                this.quoted = true;
            }
            else if (character === '{') {
                this.depth++;
            }
            else if (character === '}') {
                this.depth--;
            }
        }
        return true;
    }
}

/** Parse a journal one decoded UTF-8 chunk at a time. Only the parsed rows outlive the reader. */
export class DistributedArtifactJournal {
    private readonly fileName: string;
    private readonly object = new SingleObject();
    private pending: string[] | undefined = [];
    private readonly rows: ParsedDistributedArtifactJsonlRow[] = [];
    private remainder = '';
    private lineNumber = 0;
    private malformed = false;

    constructor(fileName: string) {
        this.fileName = fileName;
    }

    write(chunk: string): void {
        if (this.pending) {
            if (this.object.accepts(chunk)) {
                this.pending.push(chunk);
                return;
            }
            this.flushPending();
        }
        this.lines(chunk);
    }

    finish(): ParsedDistributedArtifactJsonlFile {
        if (this.pending && this.object.complete) {
            this.parse(this.pending.join(''), this.object.firstLine);
        }
        else {
            this.flushPending();
            this.parse(this.remainder.trim(), ++this.lineNumber);
        }
        return {
            fileName: this.fileName,
            format: 'jsonl',
            status: this.malformed ? 'malformed' : this.rows.length ? 'parsed' : 'empty',
            rows: this.rows
        };
    }

    private flushPending(): void {
        for (const part of this.pending ?? []) {
            this.lines(part);
        }
        this.pending = undefined;
    }

    private lines(chunk: string): void {
        const lines = (this.remainder + chunk).split('\n');
        this.remainder = lines.pop() ?? '';
        for (const line of lines) {
            this.parse(line.trim(), ++this.lineNumber);
        }
    }

    private parse(text: string, lineNumber: number): void {
        if (!text) {
            return;
        }
        try {
            this.rows.push({ lineNumber, status: 'parsed', value: JSON.parse(text) });
        }
        catch (error) {
            this.malformed = true;
            const reason = error instanceof Error ? error.message : String(error);
            this.rows.push({
                lineNumber,
                status: 'malformed',
                message: this.fileName + ':' + lineNumber + ' is not valid JSON: ' + reason
            });
        }
    }
}
