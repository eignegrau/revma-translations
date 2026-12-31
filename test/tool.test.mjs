/** The command line as a person uses it, with a stand-in for Revma on this machine. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Files, check, open, read } from '../lib/project.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'revma-translations-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fresh = (files = {}) => {
    const at = join(dir, `t${++n}`);
    mkdirSync(at);
    for (const [p, text] of Object.entries(files)) { mkdirSync(join(at, p, '..'), { recursive: true }); writeFileSync(join(at, p), text); }
    return at;
};
const run = (args, { cwd = ROOT, env = {} } = {}) => new Promise((done) => {
    const c = spawn(process.execPath, [join(ROOT, 'bin/translations.mjs'), ...args], { cwd, env: { ...process.env, REVMA_PROJECT: '', REVMA_PLATFORM: '', ...env } });
    let out = '';
    for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { out += d; });
    c.on('exit', (code) => done({ code, out }));
});
const text = (...p) => readFileSync(join(...p), 'utf8');
const texts = (project) => { const m = open(project); return Object.fromEntries(m.order.map((a) => [a, { ...m.rows[a] }])); };

test('the texts of this repository have nothing to fix', async () => {
    const r = await run(['check', '--strict']);
    assert.equal(r.code, 0, r.out);
});

test('every type has an example, its type is found, nothing is wrong in it, and it holds the texts of texts/', () => {
    assert.deepEqual(readdirSync(join(ROOT, 'examples')).sort(), Files.TYPES.map((t) => t.id).sort());
    const want = Object.values(texts(read(join(ROOT, 'texts')))).map((r) => r.el).sort();
    for (const { id } of Files.TYPES) {
        const p = read(join(ROOT, 'examples', id));
        assert.equal(p.type, id);
        assert.deepEqual(check(p).flatMap((l) => l.problems), [], id);
        const strip = (l) => l.map((v) => v.replace(/%\{name\}|%name%|:name|\{name\}/, '*')).sort();
        assert.deepEqual(strip(Object.values(texts(p)).map((r) => r.el)), strip(want), id);
    }
});

test('check: a missing text, a lost placeholder and a broken tag, and what makes it fail', async () => {
    const at = fresh({ 'en.json': '{"a":"Hi {name}","b":"<b>New</b> here","c":"Only here"}', 'de.json': '{"a":"Hallo","b":"<b>Neu hier"}' });
    const r = await run(['check', at]);
    assert.equal(r.code, 1);
    assert.match(r.out, /ERROR\s+a: a placeholder/);
    assert.match(r.out, /ERROR\s+b: a tag/);
    assert.match(r.out, /missing\s+c: has no translation \(“Only here”\)/);
    writeFileSync(join(at, 'de.json'), '{"a":"Hallo {name}","b":"<b>Neu</b> hier"}');
    assert.equal((await run(['check', at])).code, 0, 'a missing text alone is no error');
    assert.equal((await run(['check', at, '--strict'])).code, 1);
});

test('check: a script is refused, and with --rules revma everything Revma does not accept', async () => {
    const at = fresh({ 'en.json': '{"a":"Text","b":"<span>x</span>"}', 'de.json': '{"a":"<script>x</script>","b":"<span>y</span>"}' });
    const loose = await run(['check', at]);
    assert.match(loose.out, /ERROR\s+a: .*script/);
    assert.doesNotMatch(loose.out, /ERROR\s+b/);
    assert.match((await run(['check', at, '--rules', 'revma'])).out, /ERROR\s+b/);
});

test('a file that cannot be read says which one and where', async () => {
    const at = fresh({ 'en/a.php': "<?php\nreturn [\n  'a' => trans('b'),\n];\n" });
    const r = await run(['check', at]);
    assert.equal(r.code, 2);
    assert.match(r.out, /^en\/a\.php: Line 3: /);
    assert.doesNotMatch(r.out, /at .*\.js/, 'no stack');
});

test('one file that cannot be read is said, and the others are checked all the same; writing waits until it is repaired', async () => {
    const php = (v) => `<?php\nreturn ['a' => '${v}', 'b' => 'x'];\n`;
    const at = fresh({ 'lang/en/a.php': php('Hi'), 'lang/de/a.php': php('Hallo'), 'lang/de/b.php': "<?php\nuse App\\Kind;\nreturn [Kind::A->value => 'x'];\n" });
    const r = await run(['check', at]);
    assert.equal(r.code, 1);
    assert.match(r.out, /German \(de\): 2 of 2 texts/);
    assert.match(r.out, /ERROR\s+lang\/de\/b\.php: Line 2: /);
    const c = await run(['convert', at, join(at, 'out'), '--to', 'json']);
    assert.equal(c.code, 2);
    assert.match(c.out, /Nothing was written/);
    assert.ok(!existsSync(join(at, 'out')));
});

test('a folder that is no known language is said, and never taken for the original', async () => {
    const php = (v) => `<?php\nreturn ['a' => '${v}'];\n`;
    const at = fresh({ 'lang/en/a.php': php('Hi'), 'lang/de/a.php': php('Hallo'), 'lang/de_informal/a.php': php('Na'), 'lang/zz_other/a.php': php('Zz') });
    const r = await run(['check', at]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\(de-informal\): 1 of 1 texts/);
    assert.match(r.out, /Not used[^\n]*zz_other\/a\.php/);
    assert.equal(open(read(at)).rows['a.a'].en, 'Hi');
});

test('convert writes another type with its own placeholders, and never over somebody\'s files', async () => {
    const to = join(dir, 'laravel');
    const r = await run(['convert', 'texts', to, '--to', 'laravel-php']);
    assert.equal(r.code, 0, r.out);
    assert.match(text(to, 'lang/de/home.php'), /'welcome' => 'Willkommen, :name'/);
    assert.equal((await run(['convert', 'texts', to, '--to', 'laravel-php'])).code, 2);
    assert.equal((await run(['convert', 'texts', to, '--to', 'laravel-php', '--force'])).code, 0);
    assert.equal((await run(['convert', 'texts', join(dir, 'k'), '--to', 'laravel-php', '--placeholders', 'keep'])).code, 0);
    assert.match(text(dir, 'k/lang/de/home.php'), /Willkommen, \{name\}/);
    assert.match((await run(['convert', 'texts', join(dir, 'z'), '--to', 'word'])).out, /no type “word”/);
});

// ── Pulling ──────────────────────────────────────────────────────────────────

const EN = { 'nav.home': 'Home', 'nav.new': 'New', 'nav.last': 'Last', 'home.hi': 'Hi {name}', ok: 'OK' };
const revma = { config: { locales: ['en', 'de'], default_locale: 'en' }, en: { ...EN }, de: { ...EN, 'nav.home': 'Start', 'home.hi': 'Hallo {name}' }, xx: { ...EN }, calls: [] };
const server = createServer((q, s) => {
    revma.calls.push(q);
    const m = /^\/revma-api\/kino\/(?:translations\/)?(\w+)$/.exec(q.url);
    s.writeHead(m && revma[m[1]] ? 200 : 404, { 'Content-Type': 'application/json' });
    s.end(JSON.stringify((m && revma[m[1]]) || { error: 'Site not found' }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
test.after(() => server.close());
const env = { REVMA_PLATFORM: `http://127.0.0.1:${server.address().port}` };
const pull = (at, ...more) => run(['pull', 'kino', '--folder', at, ...more], { env });

test('the first pull makes the files; a text Revma only has in its own language is not called a translation', async () => {
    const at = join(dir, 'first');
    const r = await pull(at);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(JSON.parse(text(at, 'en.json')), EN);
    assert.deepEqual(JSON.parse(text(at, 'de.json')), { 'nav.home': 'Start', 'home.hi': 'Hallo {name}' });
    assert.match(r.out, /German \(de\): 3 \(nav\.new, nav\.last, ok\)/);
    assert.ok(revma.calls.every((q) => q.method === 'GET' && !q.headers.authorization && !q.headers.cookie));
    assert.match((await pull(at)).out, /^0 new, 0 changed/m);
});

test('a later pull changes only the words that differ, in every type a project can have', async () => {
    for (const { id } of Files.TYPES.filter((t) => t.id !== 'csv')) {
        const at = join(dir, `later-${id}`);
        assert.equal((await pull(at, '--type', id)).code, 0, id);
        const before = read(at, { type: id, source: 'en' });
        const de = before.files.find((f) => /de/.test(f.path) && /Start/.test(f.text));
        writeFileSync(join(at, de.path), de.text.replace('Start', 'Alt'));
        const r = await pull(at, '--type', id);
        assert.match(r.out, /^0 new, 1 changed/m, `${id}: ${r.out}`);
        assert.equal(text(at, de.path), de.text, id);
    }
});

test('no settings are needed: a later pull finds out the type of the files that are there', async () => {
    for (const { id } of Files.TYPES.filter((t) => t.id !== 'csv')) {
        const at = join(dir, `found-${id}`);
        assert.equal((await pull(at, '--type', id)).code, 0, id);
        const r = await pull(at);
        assert.match(r.out, /^0 new, 0 changed/m, `${id}: ${r.out}`);
    }
});

test('the settings a person may write in translations.json', async () => {
    const at = fresh({ 'translations.json': '{"project":"kino","languages":["de"],"folder":"mine"}' });
    const r = await run(['pull'], { cwd: at, env });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(readdirSync(join(at, 'mine')), ['de.json']);
});

test('a new text goes behind the one it follows, comments stay, and what only the files have is kept and said', async () => {
    const at = fresh({ 'en.yaml': '# ours\nnav:\n  home: Home # the start\n  last: Last\nhome:\n  hi: Hi {name}\nold: Old\nok: OK\n', 'de.yaml': 'nav:\n  home: Start\nhome:\n  hi: Hallo {name}\nok: OK\n' });
    const dry = await pull(at, '--type', 'yaml', '--dry-run');
    assert.match(dry.out, /Would write: 1 new, 0 changed/);
    assert.doesNotMatch(text(at, 'en.yaml'), /New/, 'a dry run writes nothing');
    const r = await pull(at, '--type', 'yaml');
    assert.equal(text(at, 'en.yaml'), '# ours\nnav:\n  home: Home # the start\n  new: New\n  last: Last\nhome:\n  hi: Hi {name}\nold: Old\nok: OK\n');
    assert.equal(text(at, 'de.yaml'), 'nav:\n  home: Start\nhome:\n  hi: Hallo {name}\nok: OK\n', 'OK is a translation here, the file says so');
    assert.match(r.out, /1 only in the files, not in Revma \(kept\): old/);
});

test('a language Revma got since then is a new file beside the others', async () => {
    const at = join(dir, 'first');
    revma.config.locales = ['en', 'de', 'el'];
    revma.el = { ...EN, 'nav.home': 'Αρχική' };
    assert.equal((await pull(at)).code, 0);
    assert.deepEqual(JSON.parse(text(at, 'el.json')), { 'nav.home': 'Αρχική' });
    revma.config.locales = ['en', 'de'];
});

test('what it refuses: no project, an unknown one, an address without https, a project that does not say its languages', async () => {
    const empty = fresh();
    assert.match((await run(['pull'], { cwd: empty, env })).out, /Which Revma project/);
    assert.match((await run(['pull', '../admin'], { cwd: empty, env })).out, /Which Revma project/);
    assert.match((await run(['pull', 'nobody'], { cwd: empty, env })).out, /does not know this project/);
    assert.match((await run(['pull', 'kino'], { cwd: empty, env: { REVMA_PLATFORM: 'http://revma.example' } })).out, /https/);
    revma.config = {};
    assert.match((await pull(join(empty, 'x'))).out, /which languages/);
    assert.equal((await pull(join(empty, 'x'), '--languages', 'en,de')).code, 0);
    revma.config = { locales: ['en', 'de'], default_locale: 'en' };
    assert.deepEqual(readdirSync(empty), ['x']);
});

test('an answer that wants to be more than texts stays inside the folder', async () => {
    revma.en = { ...EN, '../../evil': 'x', 'a/b.c': 'y', constructor: 'z' };
    revma.xx = { ...revma.en };
    const at = join(dir, 'inside', 'texts');
    for (const id of ['json-flat', 'laravel-php']) {
        const r = await pull(join(at, id), '--type', id);
        assert.equal(r.code, 0, r.out);
    }
    assert.deepEqual(readdirSync(join(dir, 'inside')), ['texts']);
    assert.ok(!existsSync(join(dir, 'evil.php')));
    revma.en = { ...EN };
    revma.xx = { ...EN };
});
