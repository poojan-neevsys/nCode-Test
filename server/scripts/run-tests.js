// Runs every *.test.ts under server/src with Node's built-in test runner.
// Test files are compiled to dist first (npm test runs the build before this script).
// Exits 0 when there are no tests yet.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const serverDir = path.resolve(__dirname, '..');
const srcDir = path.join(serverDir, 'src');
const distDir = path.join(serverDir, 'dist');

function findTestSources(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findTestSources(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      found.push(full);
    }
  }
  return found.sort();
}

const sources = findTestSources(srcDir);
if (sources.length === 0) {
  console.log('No test files found under server/src.');
  process.exit(0);
}

const compiled = sources.map((file) => {
  const relative = path.relative(srcDir, file);
  return path.join(distDir, relative.replace(/\.ts$/, '.js'));
});

const missing = compiled.filter((file) => !fs.existsSync(file));
if (missing.length > 0) {
  console.error(`Compiled test files are missing: ${missing.join(', ')}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...compiled], { stdio: 'inherit' });
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
