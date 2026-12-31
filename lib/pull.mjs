/**
 * The texts of a Revma project into the files of a folder.
 *
 * Read from the public address every Revma website uses itself: GET /revma-api/{project}/translations/{language}.
 * No token exists for it and none is needed. That answer never has a gap: where a language lacks a text, it holds the
 * one of the project's own language. A code no language has ("xx") gives exactly those, which is how gaps are told apart.
 */
import { Files, Formats, Problem } from './project.mjs';

const MAX = 5_000_000;
const GROUPS = /^(?:config\/locales|lib\/l10n|translations|locales|locale|lang|res)\//;

async function get(url) {
    let res;
    try { res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { Accept: 'application/json' } }); }
    catch (e) { throw new Problem(`${url} did not answer (${e.cause?.code || e.name}). Try again later.`); }
    if (res.status === 404) throw new Problem(`Revma does not know this project: ${url}`);
    if (!res.ok) throw new Problem(`${url} answered ${res.status}. Try again later.`);
    const text = await res.text();
    if (text.length > MAX) throw new Problem(`${url} is larger than 5 MB.`);
    try { return JSON.parse(text); } catch { throw new Problem(`${url} did not answer with texts.`); }
}

/** {alias: {language: text}} as the project has them, and which languages. */
export async function fetchTexts({ platform, project, languages = [] }) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,80})$/i.test(project || '')) throw new Problem('Which Revma project? Write its short name (the part before .revma.so) in translations.json, or set REVMA_PROJECT.');
    let base;
    try { base = new URL(platform); } catch { throw new Problem(`“${platform}” is not an address.`); }
    if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Problem('The address of Revma has to start with https://.');
    const root = `${base.origin}/revma-api/${project}`;
    const config = await get(`${root}/config`);
    let locales = (languages.length ? languages : Array.isArray(config.locales) ? config.locales : []).map((l) => Files.localeOfColumn(l)).filter(Boolean);
    locales = [...new Set(locales)];
    if (!locales.length) throw new Problem('This project does not say which languages it has. Write them in translations.json, for example "languages": ["en", "de"].');
    const [fallback, ...maps] = await Promise.all(['xx', ...locales].map((l) => get(`${root}/translations/${l}`)));
    const rows = Object.create(null);
    const own = Files.localeOfColumn(config.default_locale || '') || '';
    const inherited = [];
    maps.forEach((map, n) => {
        const locale = locales[n];
        for (const [alias, value] of Object.entries(map && typeof map === 'object' ? map : {})) {
            if (typeof value !== 'string' || value === '' || alias === '' || alias === '__proto__') continue;
            rows[alias] = rows[alias] || Object.create(null);
            // Without a word from the project, its first language is taken for its own.
            if (locale !== (own || locales[0]) && fallback[alias] === value) inherited.push({ alias, locale, value });
            else rows[alias][locale] = value;
        }
    });
    if (!Object.keys(rows).length) throw new Problem('This project has no texts yet.');
    return { rows, locales, source: own || locales[0], inherited };
}

/**
 * The files with the texts of Revma in them. What a file already has stays where it is: only words that differ change,
 * and a new text goes behind the one it follows in Revma.
 * @returns {{files, added, changed, gone}} files: those to write; gone: aliases only the files have
 */
export function merge(project, texts) {
    const { type } = project;
    if (type === 'csv') throw new Problem('Pulling writes one file for each language, and a table is one file for all. Pull as another type, then: node bin/translations.mjs convert texts out --to csv');
    let rows = texts.rows;
    // A text that is the same as the fallback is a translation only when the file already says so.
    const before = project.files.length ? Files.open(project) : null;
    let remote;
    try { remote = Files.exportAs({ rows, locales: texts.locales, source: project.source }, type, { form: '' }); }
    catch (e) { throw e.name === 'Refused' ? new Problem(e.message) : e; }
    for (const f of remote) f.path = f.path.replace(GROUPS, '');
    if (!project.files.length) return { files: remote.map((f) => ({ ...f, isNew: true })), added: count(rows), changed: [], gone: [] };

    const have = project.files.map((f) => ({ ...f }));
    for (const f of have) if (f.locale === '*' && Files.localesIn(type, f).length > 1) throw new Problem(`${f.path} holds every language. Pulling needs one file for each language.`);
    const topic = (path) => (type === 'laravel-php' ? Files.topicOf(type, path) : '');
    const read = (f) => Formats.read(type, f.text, { encoding: f.encoding, localeOf: Files.localeOfColumn });
    const key = (path) => path.join('\u0000');
    const changed = [];
    let added = 0;
    const fresh = [];
    for (const r of remote) {
        const from = read(r);
        const mine = have.filter((f) => Files.localesIn(type, f)[0] === r.locale && topic(f.path) === topic(r.path));
        if (!mine.length) {
            // The same place as the other languages have.
            const like = have.find((f) => topic(f.path) === topic(r.path));
            const code = Files.codeFor(type, r.locale, have.map((f) => f.code).filter(Boolean));
            fresh.push({ ...r, path: like ? Files.pathFor(type, like.path, code) : r.path, isNew: true });
            added += from.entries.length;
            continue;
        }
        let last = null;
        for (const e of from.entries) {
            const hit = mine.map((f) => [f, read(f).entries.filter((x) => key(x.path) === key(e.path) && (type !== 'po' || x.meta?.id === e.meta?.id))]).find(([, x]) => x.length);
            if (hit) {
                const [f, entries] = hit;
                if (entries[0].value !== e.value && e.value !== '') {
                    f.text = Formats.change(read(f), entries.map((entry) => ({ entry, value: e.value })));
                    f.changed = true;
                    changed.push({ alias: e.path.join('.'), locale: r.locale });
                }
            } else if (e.value !== '') {
                const f = mine[0];
                f.text = Formats.insert(read(f), e.path, e.value, last, e, r.locale, false);
                f.changed = true;
                added++;
            }
            last = e.path;
        }
    }
    const files = [...have.filter((f) => f.changed), ...fresh];
    const all = Files.open({ type, source: project.source, files: Files.exportAs({ rows: withInherited(rows, texts.inherited), locales: texts.locales, source: project.source }, type, { form: '' }).map((f) => ({ ...f, locale: type === 'yaml-rails' ? '*' : f.locale })) });
    return { files, added, changed, gone: before.order.filter((a) => !all.rows[a]) };
}

const count = (rows) => Object.values(rows).reduce((n, r) => n + Object.keys(r).length, 0);

function withInherited(rows, inherited) {
    const out = Object.assign(Object.create(null), rows);
    for (const x of inherited) out[x.alias] = { ...out[x.alias], [x.locale]: x.value };
    return out;
}

/** Texts that are the same as the project's own language: maybe a gap, maybe meant so. Said, not written. */
export function unsure(texts, project) {
    const m = project.files.length ? Files.open(project) : { rows: {} };
    return texts.inherited.filter((x) => m.rows[x.alias]?.[x.locale] !== x.value);
}
