/**
 * Takes the shared code from the Revma Admin extension: node scripts/update-vendor.mjs <…/extensions/revma-admin>
 *
 * vendor/ holds copies, never changed here. The checksums it writes and prints are the ones the extension's own test
 * reads (tests/js/fixtures/translation-files-shared.json in the Revma repository): put the same text there.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = process.argv[2];
if (!from) { console.error('Which folder? node scripts/update-vendor.mjs <…/extensions/revma-admin>'); process.exit(2); }
const to = fileURLToPath(new URL('../vendor/', import.meta.url));
const sums = {};
for (const name of ['checks.js', 'files.js', 'formats.js', 'policy.js']) {
    copyFileSync(join(from, 'lib', name), join(to, name));
    sums[name] = createHash('sha256').update(readFileSync(join(to, name))).digest('hex');
}
const text = `${JSON.stringify(sums, null, 2)}\n`;
writeFileSync(join(to, 'checksums.json'), text);
process.stdout.write(text);
