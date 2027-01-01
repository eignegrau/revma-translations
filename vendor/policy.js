/**
 * Revma Admin extension: what a translated text may contain.
 *
 * For a Revma project the server decides, by the same rules: this only gives the person an answer before saving.
 *
 * Allowed: plain text, {param}, <b> <i> <em> <strong> <br> (no attributes), <a href> with ONLY href.
 * A '<' that does not start a tag (next char not a letter, '/', '!' or '?') is text.
 *
 * A value can land inside an attribute or an inline script, so the whole value is also checked
 * for these: `on<letters>=` anywhere → event_handler; a javascript:/vbscript:/
 * data: scheme anywhere (entities decoded, tab/CR/LF removed) → bad_href; a straight " or a
 * backtick outside an allowed tag → attribute_breakout. Apostrophes stay legal.
 */
(function () {
    'use strict';

    var MAX = 5000;
    var PLAIN = { b: 1, i: 1, em: 1, strong: 1, br: 1 };
    // <, optional '/', name, everything up to the FIRST '>' (no '<' or '>' inside a tag at all):
    // a browser only shields '>' inside a quoted VALUE, never after a stray quote.
    var TAG = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^<>]*)>/;
    // What may follow the name, exactly: nothing (or '/'), or ONE href with a quoted or bare value.
    var BARE = /^[\t\n\f\r ]*\/?[\t\n\f\r ]*$/;
    var HREF = /^[\t\n\f\r ]+href[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"<>]*"|'[^'<>]*'|[^\t\n\f\r "'<>=`]+?)[\t\n\f\r ]*\/?[\t\n\f\r ]*$/i;
    var ATTR = /\s*([^\s=\/"'>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
    var EVENT_ANYWHERE = /(?<![a-z0-9_])on[a-z]+[\t\n\f\r ]*=/i;
    var SCHEME_ANYWHERE = /(?<![a-z0-9+.\-])(?:javascript|vbscript|data):/;

    function fail(reason) { return { ok: false, reason: reason }; }

    function decode(s) {
        return s
            .replace(/&#x([0-9a-f]+);?/gi, function (m, h) { return safeChar(parseInt(h, 16)); })
            .replace(/&#(\d+);?/g, function (m, d) { return safeChar(parseInt(d, 10)); })
            .replace(/&colon;/gi, ':').replace(/&tab;/gi, '\t').replace(/&newline;/gi, '\n')
            .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&');
    }
    function safeChar(n) { try { return String.fromCodePoint(n); } catch (e) { return ''; } }

    function hrefOk(raw) {
        var v = decode(raw).replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase();
        var m = /^([a-z][a-z0-9+.\-]*):/.exec(v);
        if (!m) return true; // relative: '/', '#', '?', './', '../', or a bare path
        return m[1] === 'http' || m[1] === 'https' || m[1] === 'mailto';
    }

    /** @returns {{ok: true}|{ok: false, reason: string}} */
    function check(value) {
        if (typeof value !== 'string') return fail('malformed');
        if (value.length > MAX) return fail('too_long');
        var pos = 0;
        var last = 0;
        var text = ''; // the value with every allowed tag cut out
        while ((pos = value.indexOf('<', pos)) !== -1) {
            var next = value.charAt(pos + 1);
            if (!/[a-zA-Z\/!?]/.test(next)) { pos += 1; continue; }
            var m = TAG.exec(value.slice(pos));
            if (!m) return fail('malformed');
            var closing = m[1] === '/';
            var name = m[2].toLowerCase();
            var attrSrc = m[3];
            if (name === 'script') return fail('script');
            if (/(^|[\s"'\/])on[a-z]+\s*=/i.test(attrSrc)) return fail('event_handler');
            if (!PLAIN[name] && name !== 'a') return fail('tag_not_allowed');
            var attrs = [];
            var body = attrSrc.replace(/\/\s*$/, '');
            var am;
            ATTR.lastIndex = 0;
            while ((am = ATTR.exec(body)) !== null) {
                if (am[0] === '') { ATTR.lastIndex++; continue; }
                attrs.push([am[1].toLowerCase(), am[2]]);
            }
            if (attrs.length && (closing || name !== 'a')) return fail('attribute_not_allowed');
            for (var i = 0; i < attrs.length; i++) {
                if (attrs[i][0] !== 'href') return fail('attribute_not_allowed');
                var hv = attrs[i][1] == null ? '' : attrs[i][1].replace(/^(["'])([\s\S]*)\1$/, '$2');
                if (!hrefOk(hv)) return fail('bad_href');
            }
            // The lenient read above names the reason; this decides: the tag must be exactly a
            // shape the browser and this parser read the same way.
            var strict = (name === 'a' && !closing && attrs.length) ? HREF : BARE;
            if (!strict.test(attrSrc)) return fail('malformed');
            text += value.slice(last, pos);
            pos += m[0].length;
            last = pos;
        }
        text += value.slice(last);
        if (/<!--/.test(value)) return fail('malformed');
        // Attribute and script contexts (CR-01)
        if (EVENT_ANYWHERE.test(value)) return fail('event_handler');
        if (SCHEME_ANYWHERE.test(decode(value).replace(/[\t\n\r]/g, '').toLowerCase())) return fail('bad_href');
        if (/["`]/.test(text)) return fail('attribute_breakout');
        return { ok: true };
    }

    var api = { check: check };
    globalThis.RevmaAdminPolicy = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
