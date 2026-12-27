// Prints one row per case from a probe results file: exit code, code word, first message line, per tool.
const r = require(require('path').resolve(process.argv[2] || './results.json'));
const s = (t) => {
  const e = Object.entries(t.created).find(([f]) => f.endsWith('.e'));
  const msg = (t.stdout + t.stderr).split('\n').map((x) => x.trim()).filter(Boolean).filter((x) => !/^Starting/.test(x)).slice(-1)[0] || '';
  return `${t.exit} ${e ? e[1].slice(-8, -4) : '----'} ${msg.slice(0, 32)}`;
};
for (const c of r.results) {
  const a = s(c.lcc63), b = s(c.lcc65), j = s(c.lccjs);
  const flag = a === b && b === j ? '' : a === b ? '  <== lccjs differs' : '  <== 6.3/6.5 differ';
  console.log(`${c.id} ${c.claim.padEnd(12)}| 63: ${a.padEnd(40)}| 65: ${b.padEnd(40)}| js: ${j}${flag}`);
}
