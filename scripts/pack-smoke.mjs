import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreDir = path.join(root, 'packages/core');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenwick-grid-smoke-'));

try {
  console.log(`Clean-room smoke test in ${tmpDir}`);

  // 1. Verify zero runtime dependencies before packing.
  const corePkg = JSON.parse(fs.readFileSync(path.join(coreDir, 'package.json'), 'utf8'));
  const depCount = Object.keys(corePkg.dependencies ?? {}).length;
  if (depCount !== 0) {
    throw new Error(`packages/core must have 0 runtime dependencies, found ${depCount}`);
  }

  // 2. Pack packages/core into the temp directory (never leaves a .tgz in the repo).
  const packOut = execFileSync(
    'npm',
    ['pack', '--pack-destination', tmpDir],
    { cwd: coreDir, encoding: 'utf8' },
  ).trim();
  const tarball = path.join(tmpDir, packOut.split('\n').pop().trim());
  if (!fs.existsSync(tarball)) {
    throw new Error(`Expected tarball at ${tarball}`);
  }
  console.log(`Packed ${path.basename(tarball)} (${fs.statSync(tarball).size} bytes)`);

  // 3. Create an isolated strict TypeScript consumer project in /tmp.
  const consumerDir = path.join(tmpDir, 'consumer');
  fs.mkdirSync(consumerDir);
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify({ name: 'smoke-consumer', private: true, type: 'module' }, null, 2),
  );
  fs.writeFileSync(
    path.join(consumerDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          skipLibCheck: false,
          noEmit: true,
        },
        include: ['check.ts'],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(consumerDir, 'check.ts'),
    `import {
  FenwickTree,
  MAX_PHYSICAL_HEIGHT,
  ScrollScaler,
  VirtualGrid,
  LatestQueryChannel,
  applyHeightUpdates,
} from 'fenwick-grid';

const tree = new FenwickTree(1_000_000, 40);
if (tree.totalHeight() !== 40_000_000) throw new Error('bad total');
if (tree.findIndexByOffset(39_999_960) !== 999_999) throw new Error('bad lookup');
const anchored = applyHeightUpdates(tree, 500, [0], [60]);
if (anchored !== 520) throw new Error('bad anchor');

const scaler = new ScrollScaler(MAX_PHYSICAL_HEIGHT);
scaler.setMetrics(tree.totalHeight(), 800);
if (!scaler.scaled || scaler.physicalHeight !== MAX_PHYSICAL_HEIGHT) throw new Error('bad scale');

console.log('typecheck+runtime ok', typeof VirtualGrid, typeof LatestQueryChannel);
`,
  );

  // 4. Install the packed tarball offline-friendly from disk.
  execFileSync('npm', ['install', '--no-audit', '--no-fund', tarball], {
    cwd: consumerDir,
    stdio: 'inherit',
  });

  // 5. Compile with strict TypeScript using repo's local tsc binary.
  const tscBin = path.join(root, 'node_modules/.bin/tsc');
  execFileSync(tscBin, ['-p', path.join(consumerDir, 'tsconfig.json')], {
    cwd: consumerDir,
    stdio: 'inherit',
  });

  // 6. Execute runtime smoke import using Node ESM.
  execFileSync(
    'node',
    [
      '--input-type=module',
      '-e',
      `import { FenwickTree, ScrollScaler, MAX_PHYSICAL_HEIGHT, applyHeightUpdates } from 'fenwick-grid';
const t = new FenwickTree(1_000_000, 40);
const s = new ScrollScaler();
s.setMetrics(t.totalHeight(), 800);
const a = applyHeightUpdates(t, 1000, [1], [100]);
if (t.findIndexByOffset(120) !== 1) throw new Error('lookup mismatch');
if (t.findIndexByOffset(140) !== 2) throw new Error('lookup mismatch');
if (s.physicalHeight !== MAX_PHYSICAL_HEIGHT) throw new Error('cap mismatch');
if (a !== 1060) throw new Error('anchor mismatch');
console.log('Clean-room runtime smoke PASSED');`,
    ],
    { cwd: consumerDir, stdio: 'inherit' },
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`Removed temp dir ${tmpDir}`);
}
