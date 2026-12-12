import fs from 'node:fs';
import { runUtilityBenchmark } from './benchmarks/utility.js';

const report = runUtilityBenchmark();
fs.mkdirSync('docs/benchmarks', { recursive: true });
fs.writeFileSync('docs/benchmarks/utility-benchmark.json', JSON.stringify(report, null, 2) + '\n');
const { results, ...summary } = report;
console.log(JSON.stringify(summary, null, 2));
