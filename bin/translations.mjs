#!/usr/bin/env node
/** The command line: see README.md. Exit 0 = fine, 1 = something is wrong with the texts, 2 = it could not run. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Files, Problem, check, hasFiles, languageName, open, read, whole, write } from '../lib/project.mjs';
import { fetchTexts, merge, unsure } from '../lib/pull.mjs';

const HELP = `Translation files, by alias.

  check [folder]              what is missing or broken          --strict     missing texts are an error too
                                                                 --rules revma  only what Revma accepts in a text
  convert <from> <to> --to <type>   write the files as another type  --placeholders <form>  --force
  pull [project]              the texts of a Revma project into the files   --languages en,de   --dry-run
  types                       every type and its name

Also: --type <type> and --source <language>, when they cannot be found out. A file translations.json with settings is
possible and not needed: see README.md.`;

const FORMS = { keep: '', single: 'single', double: 'double', colon: 'colon', rails: 'rails', percent: 'percent' };

function settings() {
    const at = resolve('translations.json');
    if (!existsSync(at)) return {};
    try { return JSON.parse(readFileSync(at, 'utf8')); } catch (e) { throw new Problem(`translations.json cannot be read: ${e.message}`); }
}

function short(text) { const s = String(text).replace(/\s+/g, ' '); return s.length > 60 ? `${s.slice(0, 59)}…` : s; }

function doCheck(folder, opt, set) {
    const project = read(folder, { type: opt.type || (folder === set.folder ? set.type : undefined), source: opt.source || (folder === set.folder ? set.source : undefined) });
    const m = open(project);
    let errors = 0;
    let missing = 0;
    for (const l of check(project, { rules: opt.rules || set.rules })) {
        console.log(`\n${languageName(l.locale)}: ${l.written} of ${l.total} texts`);
        for (const p of l.problems) {
            if (p.issue === 'missing') missing++; else if (p.error) errors++;
            const text = m.rows[p.alias][l.locale] || m.rows[p.alias][project.source] || '';
            console.log(`  ${p.issue === 'missing' ? 'missing' : p.error ? 'ERROR  ' : 'look at'}  ${p.alias}: ${p.say}${text ? ` (“${short(text)}”)` : ''}`);
        }
    }
    if (project.broken.length) {
        console.log('\nCannot be read, so not checked:');
        for (const x of project.broken) console.log(`  ERROR    ${x.path}: ${x.why}`);
        errors += project.broken.length;
    }
    if (project.unknown.length) console.log(`\nNot used, because the name says no language known here: ${project.unknown.map((x) => x.path).join(', ')}`);
    const bad = errors + (opt.strict ? missing : 0);
    console.log(`\n${Files.typeOf(project.type).name}: ${errors ? `${errors} to fix` : 'nothing to fix'}${missing ? `, ${missing} missing` : ''}.`);
    return bad ? 1 : 0;
}

function doConvert(from, to, opt) {
    if (!from || !to || !opt.to) throw new Problem('Like this: node bin/translations.mjs convert <from> <to> --to laravel-php');
    if (opt.placeholders && !(opt.placeholders in FORMS)) throw new Problem(`--placeholders is one of: ${Object.keys(FORMS).join(', ')}`);
    if (existsSync(to) && readdirSync(to).length && !opt.force) throw new Problem(`${to} is not empty. Choose another folder, or add --force to write over files with the same name.`);
    const project = whole(read(from, { type: opt.type, source: opt.source }));
    const m = open(project);
    try { Files.typeOf(opt.to); } catch { throw new Problem(`There is no type “${opt.to}”. Run: node bin/translations.mjs types`); }
    const form = opt.placeholders ? FORMS[opt.placeholders] : undefined;
    const files = Files.exportAs(m, opt.to, { form });
    write(to, files);
    for (const f of files) console.log(join(to, f.path));
    console.log(`${m.order.length} texts, ${m.locales.length} languages, written as ${Files.typeOf(opt.to).name}.`);
    return 0;
}

async function doPull(name, opt, set) {
    const folder = opt.folder || set.folder || 'texts';
    const texts = await fetchTexts({
        platform: process.env.REVMA_PLATFORM || 'https://platform.revma.so',
        project: name || process.env.REVMA_PROJECT || set.project,
        languages: opt.languages ? opt.languages.split(',') : set.languages || [],
    });
    const source = opt.source || set.source || texts.source;
    let type = opt.type || set.type;
    // The type of the files that are there already; the simplest one for a new folder.
    if (!type) type = existsSync(folder) && hasFiles(folder) ? read(folder).type : 'json-flat';
    const project = existsSync(folder) ? whole(read(folder, { type, source, empty: true })) : { type, source, files: [], folder };
    const out = merge(project, texts);
    if (!opt['dry-run']) write(folder, out.files);
    for (const f of out.files) console.log(`${f.isNew ? 'new    ' : 'changed'}  ${join(folder, f.path)}`);
    for (const c of out.changed.slice(0, 50)) console.log(`         ${c.locale}  ${c.alias}`);
    const same = unsure(texts, project);
    console.log(`${opt['dry-run'] ? 'Would write: ' : ''}${out.added} new, ${out.changed.length} changed. ${texts.locales.length} languages, ${Object.keys(texts.rows).length} texts in Revma.`);
    if (same.length) {
        const by = {};
        for (const x of same) (by[x.locale] = by[x.locale] || []).push(x.alias);
        console.log('Not written: Revma has no translation of these, or one that is the same as the original.');
        for (const [l, list] of Object.entries(by)) console.log(`  ${languageName(l)}: ${list.length} (${list.slice(0, 4).join(', ')}${list.length > 4 ? '…' : ''})`);
    }
    if (out.gone.length) console.log(`${out.gone.length} only in the files, not in Revma (kept): ${out.gone.slice(0, 10).join(', ')}${out.gone.length > 10 ? '…' : ''}`);
    return 0;
}

async function main() {
    const { values: opt, positionals: [command, ...args] } = parseArgs({
        allowPositionals: true,
        options: {
            type: { type: 'string' }, source: { type: 'string' }, to: { type: 'string' }, placeholders: { type: 'string' }, rules: { type: 'string' },
            languages: { type: 'string' }, folder: { type: 'string' }, strict: { type: 'boolean' }, force: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
        },
    });
    if (opt.help || !command) { console.log(HELP); return command || opt.help ? 0 : 2; }
    const set = settings();
    if (command === 'check') return doCheck(args[0] || set.folder || 'texts', opt, set);
    if (command === 'convert') return doConvert(args[0], args[1], opt);
    if (command === 'pull') return doPull(args[0], opt, set);
    if (command === 'types') { for (const t of Files.TYPES) console.log(`${t.id.padEnd(13)} ${t.name.padEnd(44)} ${t.sample}`); return 0; }
    throw new Problem(`There is no command “${command}”.\n\n${HELP}`);
}

try {
    process.exitCode = await main();
} catch (e) {
    const ours = e instanceof Problem || e.name === 'Refused' || String(e.code).startsWith('ERR_PARSE_ARGS');
    console.error(ours ? e.message : e);
    process.exitCode = 2;
}
