/** A folder of translation files as one project, on top of the shared code in vendor/. */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import '../vendor/policy.js';
import '../vendor/formats.js';
import '../vendor/checks.js';
import '../vendor/files.js';

export const Policy = globalThis.RevmaAdminPolicy;
export const Formats = globalThis.RevmaAdminFormats;
export const Checks = globalThis.RevmaAdminChecks;
export const Files = globalThis.RevmaAdminFiles;

/** Something the person can put right: shown as a sentence, without a stack. */
export class Problem extends Error {}

export function walk(folder) {
    const out = [];
    const go = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue;
            if (e.isDirectory()) go(join(dir, e.name));
            else if (e.isFile()) out.push(join(dir, e.name));
        }
    };
    let what;
    try { what = statSync(folder); } catch { throw new Problem(`There is no folder or file ${folder}.`); }
    if (what.isFile()) return { root: dirname(folder), paths: [folder] };
    go(folder);
    return { root: folder, paths: out };
}

/** Is there anything here that could be a translation file? */
export function hasFiles(folder) {
    const every = Files.TYPES.flatMap((t) => t.ext);
    return walk(folder).paths.some((p) => every.includes(p.split('.').pop().toLowerCase()));
}

/** @returns {{type, source, files, folder, broken, unknown}} what the shared code calls a project; broken and unknown: [{path, why}], files left out of it */
export function read(folder, { type, source, empty = false } = {}) {
    const { root, paths } = walk(folder);
    const every = Files.TYPES.flatMap((t) => t.ext);
    const given = paths.map((p) => ({ path: relative(root, p).split(sep).join('/'), at: p })).filter((f) => every.includes(f.path.split('.').pop().toLowerCase()));
    for (const f of given) f.bytes = new Uint8Array(readFileSync(f.at));
    if (type) { try { Files.typeOf(type); } catch { throw new Problem(`There is no type “${type}”. Run: node bin/translations.mjs types`); } }
    if (!type) {
        const votes = {};
        for (const f of given) {
            let text = '';
            try { text = Formats.decode(f.bytes, 'properties').text; } catch { /* said when it is read */ }
            const t = Files.detectType([{ path: f.path, text }]);
            if (t) votes[t] = (votes[t] || 0) + 1;
        }
        type = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
        if (!type) throw new Problem(`There are no translation files in ${folder}.`);
    }
    let files = [];
    const broken = [];
    for (const f of given) {
        if (!Files.typeOf(type).ext.includes(f.path.split('.').pop().toLowerCase())) continue;
        try { files.push(Files.take(type, f)); } catch (e) { if (e.name !== 'Refused') throw e; broken.push({ path: f.path, why: e.message }); }
    }
    if (!files.length && broken.length) throw new Problem(told(broken));
    if (!files.length && !empty) throw new Problem(`There are no files of the type ${type} in ${folder}.`);
    source = source || Files.sourceFor(type, files);
    const unknown = Files.adopt(type, files, source).map((f) => ({ path: f.path, why: 'its name says no language known here' }));
    files = files.filter((f) => f.locale);
    return { type, source, files, folder: root, broken, unknown, unlimited: true };
}

export const told = (list) => list.map((x) => `${x.path}: ${x.why}`).join('\n');

/** For what may not leave a text behind without a word. */
export function whole(project) {
    if (project.broken.length) throw new Problem(`${told(project.broken)}\n\nNothing was written. Repair these files, or take them out of the folder.`);
    return project;
}

export function open(project) {
    try { return Files.open(project); } catch (e) { throw e.name === 'Refused' ? new Problem((e.file ? `${e.file}: ` : '') + e.message) : e; }
}

export function write(folder, files) {
    for (const f of files) {
        const at = join(folder, ...Files.cleanPath(f.path).split('/'));
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, Formats.encode(f.text, f.encoding, f.bom));
    }
}

export const languageName = (l) => { try { return `${new Intl.DisplayNames(['en'], { type: 'language' }).of(l)} (${l})`; } catch { return l; } };

const SAYS = {
    missing: 'has no translation',
    placeholders: 'a placeholder of the original is missing or was changed',
    tags: 'a tag such as <b> is not closed or does not match the original',
    refused: 'contains something that may not be in a text, such as a script',
    same: 'is the same as the original',
    spacing: 'starts, ends or is filled with extra spaces',
};

/**
 * What is wrong, by language: [{locale, total, written, problems: [{alias, issue, error, say}]}].
 * rules 'revma': every text also has to be one that Revma accepts.
 */
export function check(project, { rules = '' } = {}) {
    const m = open(project);
    const strict = (value) => !Policy.check(value).ok;
    const refused = rules === 'revma' ? strict : Checks.refusedBy(Policy.check);
    return m.locales.filter((l) => l !== m.keyed).map((locale) => {
        const found = Checks.language(m.rows, m.locales, locale, { source: project.source, style: Checks.STYLE_OF[project.type], refused });
        const problems = m.order.filter((a) => found[a]).flatMap((alias) => found[alias].map((issue) => ({ alias, issue, error: Checks.ERRORS.includes(issue), say: SAYS[issue] || issue })));
        const wanted = m.order.filter((a) => m.rows[a][locale] || Checks.needed(m.rows, a, locale));
        return { locale, total: wanted.length, written: wanted.filter((a) => m.rows[a][locale]).length, problems };
    });
}
