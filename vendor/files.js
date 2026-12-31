/**
 * A set of translation files as one project: which language each file is in, the texts of all of them by alias,
 * and the same files back with some texts changed, or written as another type.
 *
 * What a project is here (plain data, it is stored as it stands):
 *   {type, source, files: [{path, locale, code, text, encoding, bom}]}
 * `locale` is our spelling of a language (pt-br), `code` the one in the file's name (pt_BR, pt-rBR). A file with
 * every language in it (a table, a Rails file, {"en": {…}, "de": {…}}) has locale '*'.
 *
 * Reading and writing one file is formats.js. Shared with the repository `revma-translations`: see there.
 */
(function () {
    'use strict';

    var F = globalThis.RevmaAdminFormats;
    var C = globalThis.RevmaAdminChecks;

    var MAX_FILES = 1000;
    var MAX_TOTAL = 4000000;
    var MAX_TEXTS = 20000;
    var MAX_LOCALES = 60;

    function dict() { return Object.create(null); }

    /** sample: where such a file usually is. out: where a new one goes, when a project is written as this type. */
    var TYPES = [
        { id: 'laravel-php', name: 'Laravel (PHP files)', ext: ['php'], sample: 'lang/en/messages.php', out: 'lang/{code}/{file}.php', region: '_' },
        { id: 'laravel-json', name: 'Laravel (JSON files)', ext: ['json'], sample: 'lang/en.json', out: 'lang/{code}.json', region: '_', keyed: true },
        { id: 'json', name: 'JSON, nested (i18next, vue-i18n, next-intl)', ext: ['json'], sample: 'locales/en.json', out: 'locales/{code}.json', region: '-' },
        { id: 'json-flat', name: 'JSON, one level ("nav.home": "Home")', ext: ['json'], sample: 'locales/en.json', out: 'locales/{code}.json', region: '-' },
        { id: 'yaml-rails', name: 'YAML for Rails (starts with the language)', ext: ['yml', 'yaml'], sample: 'config/locales/en.yml', out: 'config/locales/{code}.yml', region: '-' },
        { id: 'yaml', name: 'YAML (Symfony and others)', ext: ['yaml', 'yml'], sample: 'translations/messages.en.yaml', out: 'translations/messages.{code}.yaml', region: '_' },
        { id: 'po', name: 'gettext (PO files)', ext: ['po', 'pot'], sample: 'locale/de/LC_MESSAGES/messages.po', out: 'locale/{code}/LC_MESSAGES/messages.po', region: '_', keyed: true },
        { id: 'arb', name: 'Flutter (ARB files)', ext: ['arb'], sample: 'lib/l10n/app_en.arb', out: 'lib/l10n/app_{code}.arb', region: '_' },
        { id: 'strings', name: 'iPhone and Mac apps (.strings)', ext: ['strings'], sample: 'en.lproj/Localizable.strings', out: '{code}.lproj/Localizable.strings', region: '-', keyed: true },
        { id: 'android', name: 'Android apps (strings.xml)', ext: ['xml'], sample: 'res/values-de/strings.xml', out: 'res/values-{code}/strings.xml', region: '-r' },
        { id: 'properties', name: 'Java (.properties)', ext: ['properties'], sample: 'messages_de.properties', out: 'messages_{code}.properties', region: '_' },
        { id: 'csv', name: 'Table (CSV, one column per language)', ext: ['csv', 'tsv'], sample: 'translations.csv', out: 'translations.csv', region: '-' },
    ];

    function typeOf(id) {
        for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i];
        throw F.Refused('There is no such type: ' + id);
    }

    // ── Languages ────────────────────────────────────────────────────────────

    var CODES = dict();
    ('aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy '
        + 'ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo '
        + 'lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl '
        + 'sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu '
        + 'ace ain ang arn ast awa ban bho bpy brx cak ceb cgg chm chr ckb crh csb doi dsb enm fil frp fur gaa gom gsw haw hmn hsb jbo kaa kab kmr kok ksh lad lij '
        + 'lfn ltg lzh mai mni mwl myv nan nds nqo nso pap pcm quc sah sat sco scn shn sma smn szl tai tlh tok tzm udm vec vls wae yue zgh zza').split(' ')
        .forEach(function (c) { CODES[c] = true; });
    // Words in ordinary file names: how-to.json is no Tongan, opt-in.json no language at all.
    var WORDS = { to: 1, no: 1, is: 1, my: 1, so: 1, he: 1, an: 1, as: 1, or: 1, na: 1, io: 1, id: 1, it: 1, la: 1 };
    var names = null;

    /** pt_BR, pt-rBR, b+sr+Latn, zh-Hans-CN -> pt-br, pt-br, sr-latn, zh-hans-cn. '' = no language. */
    function localeOf(word) {
        var w = String(word == null ? '' : word).trim().replace(/^b\+/, '').replace(/[+_@]/g, '-');
        var m = /^([A-Za-z]{2,3})((?:-[A-Za-z0-9]{2,8})*)$/.exec(w);
        if (!m || !CODES[m[1].toLowerCase()]) return '';
        var rest = m[2].slice(1).split('-').filter(Boolean);
        // kab-KAB: a language without a country, as Crowdin writes it.
        if (rest.length === 1 && rest[0] === m[1].toUpperCase() && rest[0].length === 3) rest = [];
        for (var i = 0; i < rest.length; i++) {
            if (/^r[A-Z]{2}$/.test(rest[i])) rest[i] = rest[i].slice(1);
            if (!/^(?:[A-Za-z]{2}|\d{3}|[A-Za-z]{4}|valencia|formal|informal|latin|cyrillic)$/i.test(rest[i])) return '';
        }
        return [m[1]].concat(rest).join('-').toLowerCase();
    }

    /** A column of a table may also say "German" or "Deutsch (de)". */
    function localeOfColumn(word) {
        var w = String(word || '').trim();
        var own = localeOf(w);
        if (own) return own;
        var m = /[([]([\w-]{2,12})[)\]]\s*$/.exec(w);
        if (m && localeOf(m[1])) return localeOf(m[1]);
        if (!names) {
            names = dict();
            Object.keys(CODES).forEach(function (c) {
                ['en', c].forEach(function (l) { try { var n = new Intl.DisplayNames([l], { type: 'language', fallback: 'none' }).of(c); if (n) names[n.toLowerCase()] = c; } catch (e) { /* no such name */ } });
            });
        }
        return names[w.toLowerCase()] || '';
    }

    /** The language as this type writes it: the way its own files do, when one of them has a region. */
    function codeFor(type, locale, seen) {
        var parts = locale.split('-').map(function (p, i) { return !i ? p : p.length === 4 ? p[0].toUpperCase() + p.slice(1) : p.length === 2 ? p.toUpperCase() : p; });
        if (type === 'android') return parts.length === 1 ? parts[0] : parts.length === 2 && parts[1].length === 2 ? parts[0] + '-r' + parts[1] : 'b+' + parts.join('+');
        var like = (seen || []).filter(function (c) { return /[-_]/.test(c); })[0];
        var sep = like ? (/_/.test(like) ? '_' : '-') : typeOf(type).region;
        var out = parts.join(sep);
        return like && like === like.toLowerCase() ? out.toLowerCase() : out;
    }

    // ── File names ───────────────────────────────────────────────────────────

    function cleanPath(path) {
        var parts = String(path || '').replace(/\\/g, '/').split('/').filter(function (p) { return p && p !== '.' && p !== '..'; });
        var out = parts.join('/').replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_').slice(-400);
        return out || 'file';
    }

    /**
     * Where the language stands in a file's path: {before, code, after}, or null.
     * The path is before + code + after; another language's file is the same with another code.
     */
    function slotOf(type, path) {
        var cut = path.lastIndexOf('/') + 1;
        var dirs = path.slice(0, cut);
        var file = path.slice(cut);
        var dot = file.lastIndexOf('.');
        var base = dot > 0 ? file.slice(0, dot) : file;
        var make = function (from, code) { return { before: path.slice(0, from), code: code, after: path.slice(from + code.length) }; };
        var parts = dirs.split('/').slice(0, -1);
        /** The folder that is a language: from the file upwards, or downwards from the folder `from`. */
        var inFolder = function (prefix, suffix, only, from) {
            var order = parts.map(function (p, i) { return i; });
            if (from === undefined) order.reverse(); else order = order.slice(from);
            for (var n = 0; n < order.length; n++) {
                var i = order[n];
                var p = parts[i];
                if (p.slice(0, prefix.length) !== prefix || p.slice(p.length - suffix.length) !== suffix) continue;
                var code = p.slice(prefix.length, p.length - suffix.length);
                if (localeOf(code) && (!only || only(code, i))) return make(parts.slice(0, i).join('/').length + (i ? 1 : 0) + prefix.length, code);
            }
            return null;
        };
        var sure = function (code) { return !WORDS[code.toLowerCase()]; };
        if (type === 'laravel-php') return inFolder('', '', null, parts.lastIndexOf('lang') + 1) || null;
        if (type === 'android') return inFolder('values-', '');
        if (type === 'strings') return inFolder('', '.lproj') || inFolder('', '', sure);
        if (type === 'csv') return null;
        var beside = inFolder('', '', function (code, i) { return i === parts.length - 1 || parts[i + 1] === 'LC_MESSAGES'; });
        if (beside) return beside;
        if (localeOf(base)) return make(cut, base);
        // messages.de.yaml, app_pt_BR.arb, common-de.json: the end of the name.
        var end = null;
        for (var m = /[._-]/g, hit; (hit = m.exec(base)) && !end;) {
            var code = base.slice(hit.index + 1);
            if (localeOf(code) && (hit[0] !== '-' || sure(code))) end = make(cut + hit.index + 1, code);
        }
        if (end) return end;
        var first = /^([A-Za-z]{2,3}(?:[-_][A-Za-z]{2,4})?)[.]/.exec(base);
        return inFolder('', '', sure) || (first && localeOf(first[1]) ? make(cut, first[1]) : null);
    }

    /** The path of the same file in another language. */
    function pathFor(type, path, code) {
        var s = slotOf(type, path);
        if (s) return s.before + code + s.after;
        var cut = path.lastIndexOf('/') + 1;
        var dir = path.slice(0, cut);
        var file = path.slice(cut);
        if (type === 'android' && /(^|\/)values\/$/.test(dir)) return dir.slice(0, -1) + '-' + code + '/' + file;
        if (type === 'strings' && /(^|\/)Base\.lproj\/$/.test(dir)) return dir.replace(/Base\.lproj\/$/, code + '.lproj/') + file;
        if (type === 'laravel-php') return dir + code + '/' + file;
        var dot = file.lastIndexOf('.');
        return dir + file.slice(0, dot) + (type === 'properties' || type === 'arb' ? '_' : '.') + code + file.slice(dot);
    }

    /** What the file is about, whatever its language: messages, admin/users, vendor's pkg::file. */
    function topicOf(type, path) {
        var s = slotOf(type, path);
        var p = s ? s.before + '\u0001' + s.after : path;
        p = p.replace(/\.[^./]*$/, '');
        if (type === 'laravel-php') {
            var after = s ? s.after.replace(/^\//, '').replace(/\.php$/i, '') : p.slice(p.lastIndexOf('/') + 1);
            var vendor = s && /(?:^|\/)vendor\/([^/]+)\/$/.exec(s.before);
            return (vendor ? vendor[1] + '::' : '') + after;
        }
        if (type === 'strings') p = p.replace(/Base\.lproj/, '\u0001.lproj');
        if (type === 'android') p = p.replace(/values(?:-\u0001)?(?=\/)/, '\u0001');
        return p.split('/').map(function (x) { return x.replace(/^\u0001(?:\.lproj)?[._-]?|[._-]?\u0001/g, ''); }).filter(Boolean).join('/');
    }

    /** Which type these files most likely are; '' = none of ours. files: [{path, text?}] */
    function detectType(files) {
        var f = files[0];
        if (!f) return '';
        var ext = (/\.([^./]+)$/.exec(f.path) || [])[1];
        ext = ext ? ext.toLowerCase() : '';
        if (ext === 'json') {
            var doc;
            try { doc = F.read('json', f.text || ''); } catch (e) { return 'json'; }
            if (doc.boxes.length > 1) return 'json';
            var sentences = doc.entries.filter(function (e) { return /\s/.test(e.path[0]); }).length;
            if (/(^|\/)lang\/[^/]+\.json$/.test(f.path) || sentences > doc.entries.length / 3) return 'laravel-json';
            return doc.entries.some(function (e) { return /^[\w-]+\.[\w.-]+$/.test(e.path[0]); }) ? 'json-flat' : 'json';
        }
        if (ext === 'yml' || ext === 'yaml') {
            var root = /^["']?([A-Za-z]{2,3}(?:[-_][A-Za-z]{2,4})?)["']?:[ \t]*(?:#.*)?$/m.exec((f.text || '').replace(/^(?:\s*#.*|---.*|\s*)$/gm, '').trim().split('\n')[0]);
            return root && localeOf(root[1]) ? 'yaml-rails' : 'yaml';
        }
        var hit = TYPES.filter(function (t) { return t.ext.indexOf(ext) !== -1; })[0];
        return hit ? hit.id : '';
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    function readFile(type, f) { return F.read(type, f.text, { encoding: f.encoding, localeOf: localeOfColumn }); }

    /** Is every first key a language: {"en": {…}, "de": {…}}? */
    function holdsAll(type, doc) {
        if (type === 'csv' || type === 'yaml-rails') return true;
        if (type !== 'json' && type !== 'json-flat' && type !== 'yaml') return false;
        var root = doc.boxes[0];
        return !!root && root.items.length > 0 && root.items.every(function (x) {
            return !!localeOf(x.name) && doc.boxes.some(function (b) { return b.path.length === 1 && b.path[0] === x.name; });
        });
    }

    /**
     * One file as the person gave it -> a file of the project. Throws a Refused with a sentence they can act on.
     * @param {{path: string, bytes?: Uint8Array, text?: string}} given
     */
    function take(type, given) {
        var d = given.bytes ? F.decode(given.bytes, type) : { text: String(given.text), encoding: 'utf-8', bom: false };
        var f = { path: cleanPath(given.path), locale: '', code: '', text: d.text, encoding: d.encoding, bom: !!d.bom };
        var doc = readFile(type, f);
        if (holdsAll(type, doc)) {
            if (type === 'yaml-rails') doc.boxes[0].items.forEach(function (x) { if (!localeOf(x.name)) throw F.Refused('A Rails file starts with its language (de:), but this one starts with “' + x.name + '”, which is no language known here. If it is none, choose the other YAML type.'); });
            f.locale = '*';
            return f;
        }
        var s = slotOf(type, f.path);
        f.code = s ? s.code : doc.locale || '';
        f.locale = localeOf(f.code);
        if (!f.locale) f.code = '';
        return f;
    }

    /** The language of texts, and of the files that do not say theirs. */
    function sourceFor(type, files) {
        var known = [];
        files.forEach(function (f) { localesIn(type, f).forEach(function (l) { if (known.indexOf(l) === -1) known.push(l); }); });
        if (known.indexOf('en') !== -1 || !known.length || typeOf(type).keyed || files.some(function (f) { return !f.locale; })) return known.filter(function (l) { return l.split('-')[0] === 'en'; })[0] || 'en';
        return known.filter(function (l) { return l.split('-')[0] === 'en'; })[0] || known[0];
    }

    /**
     * Files that do not say their language are the original (messages.properties beside messages_de.properties), unless
     * the original is there already: then nobody knows what they are, and their texts must not be taken for it.
     */
    function adopt(type, files, source) {
        var open = files.filter(function (f) { return !f.locale; });
        var twice = ['properties', 'android', 'strings', 'po'].indexOf(type) === -1 && files.some(function (f) { return f.locale === source; });
        if (!twice) open.forEach(function (f) { f.locale = source; });
        return twice ? open : [];
    }

    function localesIn(type, f) {
        if (f.locale !== '*') return f.locale ? [f.locale] : [];
        var doc = readFile(type, f);
        if (type === 'csv') return Object.keys(doc.columns);
        return doc.boxes[0].items.map(function (x) { return localeOf(x.name); });
    }

    /** Names of files that differ only in what they are about, without the folders they share. */
    function topics(type, files) {
        var raw = files.map(function (f) { return topicOf(type, f.path); });
        if (type === 'laravel-php') return raw;
        var parts = raw.map(function (r) { return r.split('/'); });
        while (parts.length && parts.every(function (p) { return p.length > 1 && p[0] === parts[0][0]; })) parts.forEach(function (p) { p.shift(); });
        return parts.map(function (p) { return p.join('/'); });
    }

    /**
     * Every text of the project by alias.
     * rows: {alias: {locale: text}}, order: aliases as in the files, notes: {alias: what the file says about it},
     * at: {alias: {locale: [{file, entry}]}}, keyed: the language that is only the keys themselves ('' = none)
     * project.unlimited: the limits are for a browser, which keeps the files; a command line does not need them.
     */
    function open(project) {
        var type = project.type;
        var t = typeOf(type);
        var files = project.files;
        if (!files.length) throw F.Refused('There are no files.');
        var most = project.unlimited ? Infinity : 1;
        if (files.length > MAX_FILES * most) throw F.Refused('More than ' + MAX_FILES + ' files are too many for one time.');
        if (files.reduce(function (n, f) { return n + f.text.length; }, 0) > MAX_TOTAL * most) throw F.Refused('The files are larger than 4 MB together. Choose only the languages you work on.');
        var topic = topics(type, files);
        var many = type !== 'laravel-php' && type !== 'yaml-rails' && topic.some(function (x) { return x !== topic[0]; });
        var m = { type: type, source: project.source, rows: dict(), order: [], notes: dict(), at: dict(), locales: [], docs: [], topics: topic, keyed: '', others: 0 };
        var seen = function (l) { if (l && m.locales.indexOf(l) === -1) m.locales.push(l); };
        // The texts in the order of the source language, whose files are the ones written by hand.
        var turn = files.map(function (f, n) { return n; }).sort(function (a, b) { return (files[b].locale === project.source) - (files[a].locale === project.source) || a - b; });
        turn.forEach(function (n) {
            var f = files[n];
            var doc;
            try { doc = readFile(type, f); } catch (e) { e.file = f.path; throw e; }
            m.docs[n] = doc;
            m.others += doc.others;
            if (f.locale !== '*') seen(f.locale); else localesIn(type, f).forEach(seen);
            var prefix = type === 'laravel-php' ? topic[n] + '.' : many && topic[n] ? topic[n] + ':' : '';
            doc.entries.forEach(function (e) {
                var path = e.path;
                var locale = f.locale;
                if (locale === '*') { locale = e.locale || localeOf(path[0]); if (!e.locale) path = path.slice(1); }
                if (!locale || !path.length) return;
                var alias = prefix + path.join('.');
                if (!m.rows[alias]) {
                    if (m.order.length >= MAX_TEXTS * most) throw F.Refused('More than ' + MAX_TEXTS + ' texts are too many for one time.');
                    m.rows[alias] = dict();
                    m.at[alias] = dict();
                    m.order.push(alias);
                }
                (m.at[alias][locale] = m.at[alias][locale] || []).push({ file: n, entry: e, path: path });
                if (e.value !== '' || !m.rows[alias][locale]) m.rows[alias][locale] = e.value;
                var note = doc.notes[path.join('.')] || doc.notes[path[0]];
                if (note && (!m.notes[alias] || locale === project.source)) m.notes[alias] = note;
            });
        });
        // Languages somebody starts now: their files are made with the first text.
        (project.more || []).forEach(function (l) { seen(localeOf(l)); });
        // The key is the text in the source language: "Save" = "Speichern".
        if (t.keyed && project.source) {
            var own = m.locales.indexOf(project.source) !== -1;
            if (type === 'po' || !own && m.order.filter(function (a) { return /\s/.test(a); }).length * 3 > m.order.length) {
                if (!own) { m.keyed = project.source; m.locales.unshift(project.source); }
                m.order.forEach(function (a) {
                    if (m.rows[a][project.source]) return;
                    var any = m.at[a][Object.keys(m.at[a])[0]][0];
                    m.rows[a][project.source] = any.entry.text || any.path.join('.');
                });
            }
        }
        if (m.locales.length > MAX_LOCALES * most) throw F.Refused('These files hold more than ' + MAX_LOCALES + ' languages. Choose only those you work on.');
        var i = m.locales.indexOf(project.source);
        if (i > 0) m.locales.unshift(m.locales.splice(i, 1)[0]);
        return m;
    }

    // ── Writing the same files back ──────────────────────────────────────────

    function same(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }

    /** The list this path is a place of, or undefined. */
    function listOf(doc, path) { return doc.boxes.filter(function (b) { return b.list && same(b.path, path.slice(0, -1)); })[0]; }

    /** A place in a list needs the ones before it: they are filled with nothing. */
    function gapsOf(doc, path) {
        var box = listOf(doc, path);
        var out = [];
        for (var i = box ? box.items.length : 0; i < Number(path[path.length - 1]) && i < 1000; i++) out.push(path.slice(0, -1).concat(String(i)));
        return out;
    }

    /**
     * The files with these texts in them.
     * @param {Array<{alias: string, locale: string, value: string}>} changes
     * @returns {Array<{path, locale, code, text, encoding, bom, changed: boolean, isNew: boolean}>} every file, the untouched ones as they came
     */
    function apply(project, changes) {
        var m = open(project);
        var type = project.type;
        var files = project.files.map(function (f) { return Object.assign({}, f, { changed: false, isNew: false }); });
        var known = changes.filter(function (c) { return m.rows[c.alias]; });
        var place = dict();
        m.order.forEach(function (a, i) { place[a] = i; });
        known.sort(function (a, b) { return place[a.alias] - place[b.alias]; });

        var edits = files.map(function () { return []; });
        var inserts = [];
        known.forEach(function (c) {
            var at = m.at[c.alias][c.locale];
            if (at) at.forEach(function (x) { edits[x.file].push({ entry: x.entry, value: c.value }); });
            else if (c.value !== '') inserts.push(c);
        });
        edits.forEach(function (list, n) {
            if (!list.length) return;
            files[n].text = F.change(m.docs[n], list);
            files[n].changed = files[n].text !== project.files[n].text;
        });

        var docs = dict();
        var codes = files.map(function (f) { return f.code || (slotOf(type, f.path) || {}).code; }).filter(Boolean);
        var fresh = dict();
        inserts.forEach(function (c) {
            var from = m.at[c.alias][project.source] || m.at[c.alias][Object.keys(m.at[c.alias])[0]];
            var ref = from[0];
            var like = files[ref.file];
            var target = -1;
            var inList = !!listOf(m.docs[ref.file], ref.entry.path);
            // One table for all of them, or files that each hold one language and only say so inside (Rails).
            var alone = like.locale === '*' && type !== 'csv' && m.docs[ref.file].boxes[0].items.length === 1 && !!slotOf(type, like.path);
            if (like.locale === '*' && !alone) target = ref.file;
            else if (alone) files.forEach(function (f, n) { if (target === -1 && !f.isNew && m.topics[n] === m.topics[ref.file] && f.locale === '*' && rootOf(m.docs[n], c.locale)) target = n; });
            else files.forEach(function (f, n) { if (target === -1 && f.locale === c.locale && !f.isNew && m.topics[n] === m.topics[ref.file]) target = n; });
            if (target === -1) {
                // The first text of a language, or of one file of it: a whole new file.
                var id = m.topics[ref.file] + '\u0000' + c.locale;
                if (!fresh[id]) fresh[id] = { like: like, locale: c.locale, items: [] };
                if (inList) for (var i = 0; i < Number(ref.path[ref.path.length - 1]); i++) {
                    var p = ref.path.slice(0, -1).concat(String(i));
                    if (!fresh[id].items.some(function (x) { return same(x.path, p); })) fresh[id].items.push({ path: p, value: '' });
                }
                fresh[id].items.push({ path: ref.path, value: c.value, meta: ref.entry.meta });
                return;
            }
            var f = files[target];
            var read = function () { return docs[target] || (docs[target] = readFile(type, f)); };
            var write = function (path, value, after) { f.text = F.insert(read(), path, value, after, ref.entry, c.locale, inList); f.changed = true; docs[target] = null; };
            var lead = f.locale === '*' && type !== 'csv' ? [rootOf(read(), c.locale) || codeFor(type, c.locale, read().boxes[0].items.map(function (x) { return x.name; }))] : [];
            var want = lead.concat(ref.path);
            // Behind the text it follows where it was written first.
            var siblings = m.docs[ref.file].entries;
            var after = null;
            for (var k = siblings.indexOf(ref.entry) - 1; k >= 0 && !after; k--) {
                var q = like.locale === '*' && type !== 'csv' ? siblings[k].path.slice(1) : siblings[k].path;
                if (q.length === ref.path.length && same(q.slice(0, -1), ref.path.slice(0, -1))) {
                    var full = lead.concat(q);
                    if (read().entries.some(function (e) { return same(e.path, full); })) after = full;
                }
            }
            if (inList) gapsOf(read(), want).forEach(function (g) { write(g, '', null); });
            write(want, c.value, after);
        });
        Object.keys(fresh).forEach(function (id) {
            var x = fresh[id];
            var code = codeFor(type, x.locale, codes);
            var bytes = x.like.encoding === 'latin1' ? 'utf-8' : x.like.encoding;
            var text = F.create(type, x.items, code);
            files.push({ path: pathFor(type, x.like.path, code), locale: x.like.locale === '*' ? '*' : x.locale, code: x.like.locale === '*' ? '' : code, text: /\r\n/.test(x.like.text) ? text.replace(/\r?\n/g, '\r\n') : text, encoding: bytes, bom: x.like.bom, changed: true, isNew: true });
        });

        // Nobody should find out on their website that a text did not arrive.
        var back = open({ type: type, source: project.source, files: files, unlimited: project.unlimited });
        known.forEach(function (c) {
            var got = back.rows[c.alias] ? back.rows[c.alias][c.locale] || '' : '';
            if (got !== c.value && !(c.value === '' && c.locale === project.source)) throw F.Refused('“' + c.alias.slice(0, 60) + '” (' + c.locale + ') could not be written into its file.');
        });
        return files;
    }

    function rootOf(doc, locale) {
        var hit = doc.boxes[0] && doc.boxes[0].items.filter(function (x) { return localeOf(x.name) === locale; })[0];
        return hit ? hit.name : '';
    }

    // ── Writing as another type ──────────────────────────────────────────────

    /** nav.home -> [nav, home]; "Read more." is one key. */
    function partsOf(alias) { return /^[\w-]+(?:[./][\w-]+)*$/.test(alias) && alias.length < 200 ? alias.split('.') : [alias]; }

    function clash(items, type) {
        var seen = dict();
        items.forEach(function (x) {
            if (seen[x.name]) throw F.Refused('In this type “' + seen[x.name] + '” and “' + x.alias + '” would have the same name (' + x.name + '). Rename one of them, or choose another type.');
            seen[x.name] = x.alias;
        });
        return type;
    }

    /**
     * All texts as files of another type.
     * @param {{rows, order?: string[], notes?, at?, type?: string, locales: string[], source: string, keyed?: string}} m  open()'s answer, or the texts of a Revma project
     * @param {{form?: string, locales?: string[]}} opts  form: how placeholders are written ('' = as they are)
     * @returns {Array<{path, locale, code, text, encoding, bom}>}
     */
    function exportAs(m, type, opts) {
        var o = opts || {};
        var t = typeOf(type);
        var style = C.STYLE_OF[m.type] || 'any';
        var form = o.form === undefined ? (m.type === type ? '' : C.formOf(type)) : o.form;
        var order = m.order || Object.keys(m.rows);
        var locales = (o.locales || m.locales).filter(function (l) { return l !== m.keyed || !t.keyed; });
        var word = function (v) { return form ? C.convert(v, style, form) : v; };
        var note = function (a) { return (m.notes && m.notes[a]) || ''; };
        var metaOf = function (a) {
            var at = m.at && m.at[a];
            var first = at && at[Object.keys(at)[0]];
            return m.type === type && first ? first[0].entry.meta : undefined;
        };
        var file = function (path, locale, code, text) { return { path: path, locale: locale, code: code, text: text, encoding: 'utf-8', bom: false }; };
        var pathOf = function (a) {
            if (type === 'laravel-php') {
                // The first word is the file: nav.home -> nav.php. A text without one goes into messages.php.
                var p = /^((?:[\w-]+::)?[\w/-]+)[.:](.+)$/.exec(a);
                return p && (m.type === type || !/\s/.test(a)) ? [p[1]].concat(partsOf(p[2])) : ['messages', a];
            }
            if (type === 'arb') { var s = a.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); return [/^[a-z]/.test(s) ? s : /^[A-Z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : 'text_' + s]; }
            if (type === 'android') return metaOf(a) ? [a] : [a.replace(/[^A-Za-z0-9_.]+/g, '_').replace(/^(?=[\d.])/, '_')];
            if (type === 'json' || type === 'yaml' || type === 'yaml-rails') return partsOf(a.replace(/^([\w/-]+):(?=[\w-]+(?:\.|$))/, '$1.'));
            return [a];
        };
        var items = order.map(function (a) { var p = pathOf(a); return { alias: a, path: p, name: p.join('.') }; });
        clash(items, type);
        if (type === 'csv') {
            return [file(t.out, '*', '', F.create('csv', items.map(function (x) {
                var values = dict();
                locales.forEach(function (l) { values[codeFor(type, l)] = word(m.rows[x.alias][l] || ''); });
                return { path: x.path, values: values };
            }), '', locales.map(function (l) { return codeFor(type, l); })))];
        }
        var out = [];
        locales.forEach(function (l) {
            var code = codeFor(type, l);
            var mine = items.filter(function (x) { return m.rows[x.alias][l] || type === 'po'; })
                .map(function (x) { return { path: x.path, value: word(m.rows[x.alias][l] || ''), note: note(x.alias), meta: metaOf(x.alias) }; });
            if (!mine.length) return;
            if (type !== 'laravel-php') {
                var path = type === 'android' && l === m.source ? 'res/values/strings.xml' : t.out.replace('{code}', code);
                out.push(file(path, l, code, F.create(type, mine, code)));
                return;
            }
            var by = dict();
            mine.forEach(function (x) { (by[x.path[0]] = by[x.path[0]] || []).push(Object.assign(x, { path: x.path.slice(1) })); });
            Object.keys(by).forEach(function (name) {
                var v = /^([\w-]+)::(.+)$/.exec(name);
                out.push(file(v ? 'lang/vendor/' + v[1] + '/' + code + '/' + v[2] + '.php' : 'lang/' + code + '/' + name + '.php', l, code, F.create(type, by[name], code)));
            });
        });
        return out;
    }

    // ── One file to hand over ────────────────────────────────────────────────

    var TABLE = null;
    function crc(bytes) {
        if (!TABLE) {
            TABLE = [];
            for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; TABLE[n] = c >>> 0; }
        }
        var x = 0xffffffff;
        for (var i = 0; i < bytes.length; i++) x = TABLE[(x ^ bytes[i]) & 255] ^ x >>> 8;
        return (x ^ 0xffffffff) >>> 0;
    }

    /** A .zip of [{path, bytes}], not compressed. */
    function zip(files, when) {
        var d = when || new Date();
        var time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1;
        var date = Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate();
        var parts = [];
        var central = [];
        var offset = 0;
        var put = function (list) {
            var size = list.reduce(function (n, x) { return n + x[0]; }, 0);
            var b = new Uint8Array(size);
            var at = 0;
            list.forEach(function (x) { for (var i = 0; i < x[0]; i++) b[at++] = Math.floor(x[1] / Math.pow(2, 8 * i)) & 255; });
            return b;
        };
        var used = dict();
        files.forEach(function (f) {
            var path = cleanPath(f.path);
            for (var n = 2; used[path.toLowerCase()]; n++) path = cleanPath(f.path).replace(/(\.[^./]*)?$/, ' (' + n + ')$1');
            used[path.toLowerCase()] = true;
            var name = new TextEncoder().encode(path);
            // 0x0800: the name is UTF-8.
            var same = [[2, 0x0800], [2, 0], [2, time], [2, date], [4, crc(f.bytes)], [4, f.bytes.length], [4, f.bytes.length], [2, name.length], [2, 0]];
            var head = put([[4, 0x04034b50], [2, 20]].concat(same));
            parts.push(head, name, f.bytes);
            central.push(put([[4, 0x02014b50], [2, 20], [2, 20]].concat(same, [[2, 0], [2, 0], [2, 0], [4, 0], [4, offset]])), name);
            offset += head.length + name.length + f.bytes.length;
        });
        var size = central.reduce(function (n, b) { return n + b.length; }, 0);
        parts = parts.concat(central, [put([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])]);
        var out = new Uint8Array(parts.reduce(function (n, b) { return n + b.length; }, 0));
        var at = 0;
        parts.forEach(function (b) { out.set(b, at); at += b.length; });
        return out;
    }

    /** Files of a project -> {name, bytes}: one as it is, several in one .zip. */
    function pack(files, name) {
        var list = files.map(function (f) { return { path: f.path, bytes: F.encode(f.text, f.encoding, f.bom) }; });
        if (list.length === 1) return { name: list[0].path.split('/').pop(), bytes: list[0].bytes };
        return { name: (String(name || 'translations').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'translations') + '.zip', bytes: zip(list) };
    }

    var api = {
        TYPES: TYPES, typeOf: typeOf, localeOf: localeOf, localeOfColumn: localeOfColumn, codeFor: codeFor, slotOf: slotOf, pathFor: pathFor, topicOf: topicOf,
        detectType: detectType, take: take, sourceFor: sourceFor, adopt: adopt, localesIn: localesIn, open: open, apply: apply, exportAs: exportAs, zip: zip, pack: pack,
        cleanPath: cleanPath, MAX_FILES: MAX_FILES, MAX_TOTAL: MAX_TOTAL,
    };
    globalThis.RevmaAdminFiles = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
