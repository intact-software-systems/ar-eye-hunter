import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Drops every packet from and to these UDP ports of this machine until `lift`; needs the rights to change its packet filter. */
export class UdpPortBlock {
    private readonly rules: readonly (readonly string[])[];

    private constructor(rules: readonly (readonly string[])[]) {
        this.rules = rules;
    }

    static async open(ports: readonly number[]): Promise<UdpPortBlock> {
        const block = new UdpPortBlock(
            ports.flatMap((port) =>
                ['--sport', '--dport'].map((side) => ['OUTPUT', '-p', 'udp', side, String(port), '-j', 'DROP'])
            )
        );
        await block.change('-A');
        return block;
    }

    async lift(): Promise<void> {
        await this.change('-D');
    }

    private async change(operation: '-A' | '-D'): Promise<void> {
        for (const rule of this.rules) {
            await run('iptables', ['-w', operation, ...rule]);
        }
    }
}
