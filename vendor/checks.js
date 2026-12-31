/**
 * What is wrong with a translated text, compared with the text it was translated from.
 *
 * For a Revma project the platform decides; `check` without a style is the same list. For translation files nobody else looks,
 * so the same questions are asked here, in the words of each kind of file: a placeholder is :name in Laravel,
 * %{name} in Rails, %1$s in an Android app.
 *
 * Shared with the repository `revma-translations`: see formats.js. Pure, no DOM.
 */
(function () {
    'use strict';

    var ERRORS = ['missing', 'placeholders', 'tags', 'refused'];
    var WARNINGS = ['same', 'spacing'];

    var REVMA = /\{\{[^{}]*\}\}|\{[^{}]*\}|%(?:\d+\$)?[sd]|(?<![\p{L}\p{N}_:/]):[a-z_][a-z0-9_]*/gu;
    var CHOICE = /\{\s*(\w+)\s*,\s*(?:plural|select|selectordinal)\s*,/g;
    var TAGS = /<(\/?[a-z][a-z0-9]*)\b[^>]*>/gi;

    var NAMED = '\\$t\\([^()]*\\)|%\\{[^{}]*\\}|\\{\\{[^{}]*\\}\\}|\\{[^{}]*\\}|%\\([\\w.]+\\)[sdifge]';
    var PERCENT = '%[A-Za-z_][\\w.-]{2,}%';
    var COLON = '(?<![\\p{L}\\p{N}_:/]):[A-Za-z_]\\w*';
    // Where a text is no format string, "100%sicher" is no placeholder: a letter behind it says so.
    var WEAK = '%(?:\\d+\\$)?[sd@](?![A-Za-z])';
    var STRONG = '%(?:\\d+\\$)?[-+0#]*\\d*(?:\\.\\d+)?(?:hh|h|ll|l|q|z|t|j|L)?[@sdiufFeEgGxXoc]';
    var LINK = '@(?:\\.\\w+)?:\\(?[\\w.]+\\)?';

    function re() { return new RegExp(['%%'].concat([].slice.call(arguments)).join('|'), 'gu'); }

    var STYLES = Object.create(null);
    STYLES.laravel = re(NAMED, WEAK, COLON);
    STYLES.js = re(NAMED, LINK, WEAK);
    STYLES.rails = re(NAMED); // %d and %b are parts of a date there
    STYLES.symfony = re(NAMED, PERCENT, WEAK);
    STYLES.printf = re(NAMED, STRONG);
    STYLES.icu = re(NAMED, WEAK);
    STYLES.any = re(NAMED, PERCENT, WEAK, COLON);

    var STYLE_OF = Object.create(null);
    [['laravel-php', 'laravel'], ['laravel-json', 'laravel'], ['json', 'js'], ['json-flat', 'js'], ['yaml-rails', 'rails'], ['yaml', 'symfony'],
        ['po', 'printf'], ['strings', 'printf'], ['android', 'printf'], ['arb', 'icu'], ['properties', 'icu'], ['csv', 'any']]
        .forEach(function (x) { STYLE_OF[x[0]] = x[1]; });

    function all(regex, text) { regex.lastIndex = 0; return String(text).match(regex) || []; }

    function choices(text) {
        var out = [];
        String(text).replace(CHOICE, function (m, name) { if (out.indexOf(name) === -1) out.push(name); return m; });
        return out.sort();
    }

    /** One text for one thing and many: "one apple|:count apples" in Laravel, "car | cars" in vue-i18n. */
    function isForms(text, style) { return style === 'laravel' && text.indexOf('|') !== -1 || style === 'js' && / \| /.test(text); }

    /** @returns {string[]} sorted: a translation may move a placeholder, never lose one */
    function placeholders(text, style) {
        text = String(text);
        var names = choices(text);
        if (names.length) return names;
        if (!style) return all(REVMA, text).map(function (p) { return p.replace(/\s+/g, ''); }).sort();
        var forms = isForms(text, style);
        if (style === 'laravel' && forms) text = text.replace(/(^|\|)\s*(?:\{[\d,*\s-]+\}|[[\]][\d,*\s-]+[[\]])/g, '$1');
        var n = 0;
        var numbered = false;
        var out = all(STYLES[style] || STYLES.any, text).filter(function (p) { return p !== '%%'; }).map(function (p) {
            p = p.replace(/\s+/g, '');
            if (p[0] === ':') return p.toLowerCase();                              // :Name is :name with a capital
            if (p[0] === '{' && p[1] !== '{') return p.replace(/^\{(\w+),.*$/, '{$1}'); // {d, date, short}: its form may differ
            var f = /^%(?:(\d+)\$)?(.*)$/.exec(p);
            if (style !== 'printf' || !f || /^[({]/.test(f[2])) return p;
            // %s and %d are taken in order, so two of them may only change places when they are numbered.
            if (f[1]) numbered = true;
            return '%' + (f[1] || ++n) + '$' + f[2].replace(/i$/, 'd');
        });
        // Each form of a plural holds the placeholder again, and languages have different numbers of forms.
        if (forms || numbered) out = out.filter(function (p, i) { return out.indexOf(p) === i; });
        return out.sort();
    }

    function tags(text) { return all(TAGS, text).map(function (t) { return /^<(\/?[a-z][a-z0-9]*)/i.exec(t)[1].toLowerCase(); }).sort(); }

    function blank(s) { return s === null || s === undefined || /^[ \t\n\r\0\v]*$/.test(s); }

    function edges(s) { return (/^\s/.test(s) ? '1' : '0') + (/\s$/.test(s) ? '1' : '0'); }

    /**
     * @param {?string} source  null = nothing to compare with
     * @param {{style?: string, refused?: boolean}} opts  refused: the caller's own rules say nobody may save this value
     * @returns {string[]}
     */
    function check(source, value, opts) {
        var style = opts && opts.style;
        value = String(value == null ? '' : value);
        if (blank(value)) return blank(source) ? [] : ['missing'];
        var found = opts && opts.refused ? ['refused'] : [];
        if (blank(source)) return found;
        if (placeholders(source, style).join('\n') !== placeholders(value, style).join('\n')) found.push('placeholders');
        if (tags(source).join() !== tags(value).join()) found.push('tags');
        if (source === value) {
            var left = value.replace(style ? STYLES[style] || STYLES.any : REVMA, '').replace(/<[^>]*>/g, '');
            if (/\p{L}{2}/u.test(left)) found.push('same');
        }
        if (edges(source) !== edges(value)) found.push('spacing');
        return found;
    }

    /** The language `locale` is compared with: the one named, else English, else the first other one. '' for that one itself. */
    function sourceOf(locales, locale, source) {
        var from = source || (locales.indexOf('en') !== -1 ? 'en' : locales[0]);
        return !from || from === locale ? '' : from;
    }

    function isError(issues) { return issues.some(function (i) { return ERRORS.indexOf(i) !== -1; }); }

    var FORM = /^(.*[._])(zero|one|two|few|many)$/;
    var uses = Object.create(null);

    /** items.one beside items.other: the form of a plural, as Rails and i18next keep them. '' = it is none. */
    function formIn(rows, alias) {
        var m = FORM.exec(alias);
        return m && rows[m[1] + 'other'] ? m[2] : '';
    }

    /** Japanese has no "one", English no "few": a form that a language does not have is not missing in it. */
    function needed(rows, alias, locale) {
        var form = formIn(rows, alias);
        if (!form) return true;
        if (!uses[locale]) {
            try { uses[locale] = new Intl.PluralRules(locale).resolvedOptions().pluralCategories; } catch (e) { uses[locale] = ['zero', 'one', 'two', 'few', 'many']; }
        }
        return uses[locale].indexOf(form) !== -1;
    }

    /** "one person" and "%{count} person" are both right for one: only the number may come or go. */
    function sameButNumber(source, value, other, style) {
        var from = placeholders(source, style);
        var number = placeholders(other, style).filter(function (p) { return from.indexOf(p) === -1; });
        var rest = function (list) { return list.filter(function (p) { return !/count/i.test(p) && number.indexOf(p) === -1; }).join('\n'); };
        return rest(from) === rest(placeholders(value, style));
    }

    /**
     * Every text of one language that has something wrong with it: {alias: [issues]}.
     * opts: {source?, style?, refused?: function(value, sourceValue): boolean}
     */
    function language(rows, locales, locale, opts) {
        var o = opts || {};
        var from = sourceOf(locales, locale, o.source);
        var out = Object.create(null);
        Object.keys(rows).forEach(function (alias) {
            var row = rows[alias];
            var value = String(row[locale] == null ? '' : row[locale]);
            var source = from ? row[from] : null;
            if (from && blank(source)) source = null;
            var issues;
            if (o.style && blank(value) && !needed(rows, alias, locale)) return;
            if (blank(value) && !source) issues = Object.keys(row).some(function (l) { return !blank(row[l]); }) ? ['missing'] : [];
            else issues = check(source, value, { style: o.style, refused: !!o.refused && !blank(value) && o.refused(value, source) });
            if (o.style && source && issues.indexOf('placeholders') !== -1 && formIn(rows, alias)
                && sameButNumber(source, value, rows[FORM.exec(alias)[1] + 'other'][from] || '', o.style)) issues = issues.filter(function (i) { return i !== 'placeholders'; });
            if (issues.length) out[alias] = issues;
        });
        return out;
    }

    /** The words of a text as a page shows them: without tags, spaces are one. */
    function untagged(text) {
        return String(text == null ? '' : text).replace(/<br\s*\/?>/gi, ' ').replace(/<\/?[a-z][^<>]*>/gi, '')
            .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, function (m, n) { return { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }[n]; })
            .replace(/\s+/g, ' ').trim();
    }

    /**
     * What nobody may put into a file by translating: a script, an event handler, a javascript: link that the source
     * does not have either. What else a website allows in its texts is its own business.
     * @param {function(string): {ok: boolean, reason?: string}} policy  RevmaAdminPolicy.check
     */
    function refusedBy(policy) {
        return function (value, source) {
            var r = policy(value);
            if (r.ok || ['script', 'event_handler', 'bad_href'].indexOf(r.reason) === -1) return false;
            var s = blank(source) ? { ok: true } : policy(source);
            return s.ok || s.reason !== r.reason;
        };
    }

    /**
     * How a text can stand on a page: its fixed parts and what comes between them. Tags are gone and spaces are one.
     * Empty for a plural message: which of its words are shown, only the website knows.
     * @returns {Array<{literals: string[], params: string[]}>}
     */
    function pieces(text, style) {
        text = String(text == null ? '' : text);
        if (choices(text).length) return [];
        var plain = untagged(text);
        var ways = style === 'icu' && plain.indexOf("''") !== -1 ? [plain, plain.replace(/''/g, "'")] : [plain];
        return ways.filter(Boolean).map(function (s) {
            var literals = [''];
            var params = [];
            var from = 0;
            s.replace(STYLES[style] || STYLES.any, function (m) {
                var at = arguments[arguments.length - 2];
                literals[literals.length - 1] += s.slice(from, at);
                from = at + m.length;
                if (m === '%%') literals[literals.length - 1] += '%';
                else { params.push(m.replace(/^[^\w]+|[^\w]+$/g, '') || String(params.length)); literals.push(''); }
                return m;
            });
            literals[literals.length - 1] += s.slice(from);
            return { literals: literals, params: params };
        });
    }

    var FORMS = Object.create(null);
    FORMS.colon = [':', ''];
    FORMS.single = ['{', '}'];
    FORMS.double = ['{{', '}}'];
    FORMS.rails = ['%{', '}'];
    FORMS.percent = ['%', '%'];

    /** The form a type of file uses for a named placeholder; '' = it has none of its own, texts stay as they are. */
    function formOf(type) {
        return { 'laravel-php': 'colon', 'laravel-json': 'colon', 'yaml-rails': 'rails', yaml: 'percent', json: 'single', 'json-flat': 'single', arb: 'single' }[type] || '';
    }

    /** {name}, {{name}}, %{name}, %name% and :name written in another of these ways. Numbers, %s and plurals stay. */
    function convert(text, style, form) {
        var to = FORMS[form];
        if (!to || choices(text).length) return text;
        var colon = style === 'laravel' || style === 'any';
        var percent = style === 'symfony' || style === 'any';
        var find = new RegExp('(?:\\{\\{\\s*([A-Za-z_][\\w.]*)\\s*\\}\\}|%\\{([A-Za-z_]\\w*)\\}|\\{([A-Za-z_][\\w.]*)\\}' + (percent ? '|%([A-Za-z_]\\w{2,})%' : '|(?!)()') + (colon ? '|(?<![\\p{L}\\p{N}_:/]):([A-Za-z_]\\w*)' : '|(?!)()') + ')', 'gu');
        return String(text).replace(find, function (m, a, b, c, d, e) { return to[0] + (a || b || c || d || e) + to[1]; });
    }

    var api = {
        ERRORS: ERRORS, WARNINGS: WARNINGS, STYLE_OF: STYLE_OF, FORMS: Object.keys(FORMS), check: check, language: language, needed: needed, sourceOf: sourceOf, isError: isError,
        placeholders: placeholders, pieces: pieces, untagged: untagged, refusedBy: refusedBy, formOf: formOf, convert: convert, blank: blank,
    };
    globalThis.RevmaAdminChecks = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
