/** vendor/ is the code of the Revma Admin extension, unchanged. EXTENSION=<…/extensions/revma-admin> compares the files too. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const at = (name) => new URL(`../vendor/${name}`, import.meta.url);

test('the copies are the ones written down', () => {
    const sums = JSON.parse(readFileSync(at('checksums.json'), 'utf8'));
    assert.deepEqual(Object.keys(sums), ['checks.js', 'files.js', 'formats.js', 'policy.js']);
    for (const [name, sum] of Object.entries(sums)) {
        assert.equal(createHash('sha256').update(readFileSync(at(name))).digest('hex'), sum, `vendor/${name} was changed here. Change it in the extension, then run scripts/update-vendor.mjs.`);
    }
});

test('and the extension has the same', { skip: process.env.EXTENSION ? false : 'set EXTENSION to compare' }, () => {
    for (const name of ['checks.js', 'files.js', 'formats.js', 'policy.js']) assert.ok(readFileSync(at(name)).equals(readFileSync(join(process.env.EXTENSION, 'lib', name))), name);
    assert.equal(readFileSync(at('checksums.json'), 'utf8').trim(), readFileSync(join(process.env.EXTENSION, '../../tests/js/fixtures/translation-files-shared.json'), 'utf8').trim());
});
