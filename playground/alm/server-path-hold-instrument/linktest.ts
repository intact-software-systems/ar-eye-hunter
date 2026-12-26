// Checks the link: rate, delay, loss, over TCP and UDP together.
const p = Bun.spawn(['bun', 'link.ts', '91'], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
const lines = p.stdout.pipeThrough(new TextDecoderStream()).getReader(); console.log((await lines.read()).value);
const set = (o: unknown) => { p.stdin.write(JSON.stringify(o) + '\n'); p.stdin.flush(); };
let got = 0, first = 0, last = 0;
const server = Bun.listen({ hostname: '10.9.0.1', port: 7777, socket: { data(s, d) { if (!first) first = performance.now(); got += d.length; last = performance.now(); if (d.length < 10) s.write('pong'); } } });
const client = `const s=await Bun.connect({hostname:'10.9.0.1',port:7777,socket:{data(){console.log('rtt',Math.round(performance.now()-globalThis.t));if(++globalThis.n<4){globalThis.t=performance.now();s.write('ping')}else{s.write(Buffer.alloc(+process.argv[1]));setTimeout(()=>process.exit(),+process.argv[2])}}}});globalThis.n=0;globalThis.t=performance.now();s.write('ping')`;
for (const [name, up, down, size] of [['delay 25', { delayMs: 25 }, { delayMs: 25 }, 2e6], ['cap 125 kB/s', { bytesPerSecond: 125000 }, {}, 1.25e6], ['cap and 5% loss', { loss: .05 }, { loss: .05 }, 1.25e6]] as const) {
    set({ up, down, seed: 5 }); got = 0; first = 0;
    const q = Bun.spawn(['ip', 'netns', 'exec', 'pl91', 'node', 'bulk.cjs', String(size)], { stdout: 'pipe' }); const text = await new Response(q.stdout).text();
    console.log(name, text.replace(/\n/g, ' '), `${got} bytes in ${Math.round(last - first)} ms = ${Math.round(got / (last - first))} kB/s`);
    p.stdin.write('stats\n'); p.stdin.flush(); console.log((await lines.read()).value!.trim());
}
server.stop(true); p.stdin.end(); await p.exited; process.exit(0);
