/**
 * Translation files: reading and writing one file of each type.
 *
 * read(type, text) finds every text in the file and WHERE it stands. A change replaces exactly that place, so
 * comments, order, quotes and spacing stay as the person wrote them, and an unchanged file is the same file.
 * create(type, …) writes a new file from nothing, for a new language or for another type.
 *
 * Nothing is executed. A Laravel file is PHP: it is read as text here, only literals and arrays of them, and
 * anything else (a function call, a variable) is refused with its line. Every reader refuses what it does not
 * understand; none of them guesses.
 *
 * Shared with the repository `revma-translations` (vendor/): change it here, then copy it there. A test on both
 * sides compares the checksum. Plain classic script, no dependencies: runs in a page, in the worker and in Node.
 */
(function () {
    'use strict';

    var MAX_FILE = 2000000;
    var MAX_DEPTH = 30;
    var MAX_ENTRIES = 50000;

    function dict() { return Object.create(null); }

    /** What a person reads when a file cannot be used: always with the line. */
    function Refused(why, line) {
        var e = new Error((line ? 'Line ' + line + ': ' : '') + why);
        e.name = 'Refused';
        e.line = line || 0;
        return e;
    }

    function lineOf(text, pos) {
        var n = 1;
        for (var i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) n++;
        return n;
    }

    function eolOf(text) { return /\r\n/.test(text) ? '\r\n' : '\n'; }

    function lineEnd(text, pos) {
        var at = text.indexOf('\n', pos);
        if (at === -1) return text.length;
        return text[at - 1] === '\r' && at - 1 >= pos ? at - 1 : at;
    }

    function lineStart(text, pos) { return text.lastIndexOf('\n', pos - 1) + 1; }

    function indentAt(text, pos) { return /^[ \t]*/.exec(text.slice(lineStart(text, pos), pos))[0]; }

    function short(s) { s = String(s).split('\n')[0]; return s.length > 40 ? s.slice(0, 39) + '…' : s; }

    function safeName(name, text, pos) {
        if (name === '__proto__') throw Refused('A key may not be called “__proto__”.', lineOf(text, pos));
        return name;
    }

    function hex4(c) { return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4); }

    /** Places to replace, applied together; two at one place keep their order. */
    function splice(text, list) {
        var out = '';
        var at = 0;
        list.map(function (s, i) { return { s: s, i: i }; }).sort(function (a, b) { return a.s.start - b.s.start || a.i - b.i; }).forEach(function (x) {
            out += text.slice(at, x.s.start) + x.s.text;
            at = x.s.end;
        });
        return out + text.slice(at);
    }

    /** A regular expression tried at one place only. */
    function at(re, text, pos) { re.lastIndex = pos; return re.exec(text); }

    // ── Objects in objects: JSON and PHP ─────────────────────────────────────

    function nest(syn, rest, value, indent, unit, eol, inList) {
        if (!rest.length) return syn.str(value);
        var inner = indent + unit;
        var list = inList && rest.length === 1;
        var v = nest(syn, rest.slice(1), value, inner, unit, eol, inList);
        return (list ? '[' : syn.open) + eol + inner + (list ? v : syn.pair(rest[0], v)) + (syn.trailing ? ',' : '') + eol + indent + (list ? ']' : syn.close);
    }

    /** A new text in a file of boxes: next to the one it follows elsewhere, else at the end of its box. */
    function insertBox(doc, path, value, after, inList) {
        var text = doc.text;
        var syn = doc.syntax;
        var eol = eolOf(text);
        var box;
        var i = path.length - 1;
        for (; i >= 0; i--) {
            box = doc.boxes.filter(function (b) { return b.path.length === i && b.path.every(function (p, n) { return p === path[n]; }); })[0];
            if (box) break;
        }
        if (!box) throw Refused('There is no place for “' + short(path.join('.')) + '” in this file.');
        var name = path[i];
        var rest = path.slice(i + 1);
        if (box.items.some(function (x) { return x.name === name; })) { name = path.slice(i).join('.'); rest = []; }
        var first = box.items[0];
        var inline = !!first && text.slice(box.open, first.start).indexOf('\n') === -1;
        var outer = indentAt(text, lineStart(text, box.open) + /^[ \t]*/.exec(text.slice(lineStart(text, box.open)))[0].length);
        var indent = first && !inline ? indentAt(text, first.start) : outer + doc.unit;
        var inner = nest(syn, rest, value, indent, doc.unit, eol, inList);
        var member = box.list ? inner : syn.pair(name, inner);
        if (!first) {
            var kept = text.slice(box.open, box.close).replace(/\s+$/, '');
            return splice(text, [{ start: box.open, end: box.close, text: kept + eol + indent + member + (syn.trailing ? ',' : '') + eol + outer }]);
        }
        var x = box.items.filter(function (n) { return n.name === after; })[0] || box.items[box.items.length - 1];
        var sep = inline ? ' ' : eol + indent;
        // A remark at the end of the line belongs to the text before it.
        var past = function (p) { var m = inline ? null : at(syn.remark, text, p); return m ? p + m[0].length : p; };
        if (x.comma >= 0) { var p = past(x.comma); return splice(text, [{ start: p, end: p, text: sep + member + ',' }]); }
        var q = past(x.end);
        return splice(text, [{ start: x.end, end: x.end, text: ',' }, { start: q, end: q, text: sep + member }]);
    }

    function unitOf(text, box, fallback) {
        var first = box && box.items[0];
        return first && text.slice(box.open, first.start).indexOf('\n') !== -1 && indentAt(text, first.start) || fallback;
    }

    // ── JSON ─────────────────────────────────────────────────────────────────

    var J_WS = /[ \t\r\n]*/y;
    var J_STR = /"[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"/y;
    var J_LIT = /(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/y;

    function jsonSyntax(text) {
        var plain = /[^\x00-\x7f]/.test(text);
        var ascii = !plain && /\\u[0-9a-f]{4}/i.test(text); // a file that writes é as \u00e9 goes on doing so
        var slash = text.indexOf('\\/') !== -1;
        var str = function (v) {
            var s = JSON.stringify(String(v));
            if (ascii) s = s.replace(/[^\x00-\x7f]/g, hex4);
            return slash ? s.replace(/\//g, '\\/') : s;
        };
        return { open: '{', close: '}', trailing: false, remark: /(?!)/y, str: str, pair: function (name, v) { return str(name) + ': ' + v; } };
    }

    function readJson(text, arb) {
        var doc = { text: text, entries: [], boxes: [], others: 0, syntax: jsonSyntax(text), notes: dict(), locale: '' };
        var pos = 0;
        var fail = function (why) { throw Refused(why, lineOf(text, pos)); };
        var ws = function () {
            pos += at(J_WS, text, pos)[0].length;
            if (text[pos] === '/' && /[/*]/.test(text[pos + 1] || '')) fail('JSON cannot hold comments. Remove it and add the file again.');
        };
        var string = function () {
            var m = at(J_STR, text, pos);
            if (!m) fail('A text in quotes is not closed.');
            var v;
            try { v = JSON.parse(m[0]); } catch (e) { fail('This text has a character JSON does not allow: ' + short(m[0])); }
            pos += m[0].length;
            return v;
        };
        var value = function (path) {
            ws();
            var c = text[pos];
            if (c === '{' || c === '[') { box(path, c === '['); return; }
            var start = pos;
            if (c === '"') {
                var v = string();
                doc.entries.push({ path: path, value: v, start: start, end: pos, put: doc.syntax.str });
                return;
            }
            var m = at(J_LIT, text, pos);
            if (!m) fail(c === undefined ? 'The file ends too early.' : 'This is not JSON: ' + short(text.slice(pos)));
            pos += m[0].length;
            if (m[0] === 'null') doc.entries.push({ path: path, value: '', start: start, end: pos, put: doc.syntax.str }); // not translated yet
            else doc.others++;
        };
        var box = function (path, list) {
            if (path.length > MAX_DEPTH) fail('This file is nested too deeply.');
            var b = { path: path, list: list, items: [], open: pos + 1, close: 0 };
            var end = list ? ']' : '}';
            doc.boxes.push(b);
            pos++;
            ws();
            while (text[pos] !== end) {
                var start = pos;
                var name = String(b.items.length);
                if (!list) {
                    if (text[pos] !== '"') fail(b.items.length && b.items[b.items.length - 1].comma >= 0 ? 'A comma after the last text is not allowed in JSON.' : 'A name in quotes was expected here: ' + short(text.slice(pos)));
                    name = safeName(string(), text, start);
                    ws();
                    if (text[pos] !== ':') fail('There is no “:” after “' + short(name) + '”.');
                    pos++;
                }
                value(path.concat(name));
                var item = { name: name, start: start, end: pos, comma: -1 };
                b.items.push(item);
                ws();
                if (text[pos] === ',') { pos++; item.comma = pos; ws(); if (text[pos] === end) { pos = item.comma; fail('A comma after the last text is not allowed in JSON.'); } }
                else if (text[pos] !== end) fail(text[pos] === undefined ? 'The file ends too early.' : 'A comma is missing before this: ' + short(text.slice(pos)));
            }
            b.close = pos;
            pos++;
        };
        ws();
        if (text[pos] !== '{') fail('The file has to start with “{”.');
        value([]);
        ws();
        if (pos < text.length) fail('There is something after the end: ' + short(text.slice(pos)));
        doc.unit = unitOf(text, doc.boxes[0], '  ');
        if (arb) {
            doc.entries = doc.entries.filter(function (e) {
                if (e.path[0] === '@@locale') doc.locale = e.value;
                if (e.path[0][0] !== '@') return true;
                if (e.path.length === 2 && e.path[1] === 'description') doc.notes[e.path[0].slice(1)] = e.value;
                return false;
            });
        }
        return doc;
    }

    // ── Laravel PHP ──────────────────────────────────────────────────────────

    var P_WS = /(?:[ \t\r\n]+|\/\/[^\n]*|#(?!\[)[^\n]*|\/\*[\s\S]*?\*\/)*/y;
    var P_NUM = /[-+]?(?:\d[\d_]*)?\.?\d+(?:[eE][+-]?\d+)?/y;
    var P_WORD = /(?:true|false|null)\b/iy;
    var P_HEAD = /<\?php(?=\s)/y;
    var P_STRICT = /declare\s*\(\s*strict_types\s*=\s*[01]\s*\)\s*;/iy;
    var P_RETURN = /return\b/iy;
    var P_ARRAY = /array\s*\(/iy;
    var P_TAIL = /\?>\s*$/y;
    var P_REMARK = /[ \t]*(?:\/\/[^\r\n]*|#(?!\[)[^\r\n]*|\/\*[^\r\n]*?\*\/)/y;
    var P_ESC = { n: '\n', t: '\t', r: '\r', v: '\v', e: '\x1b', f: '\f', '\\': '\\', '$': '$', '"': '"' };

    function phpSingle(v) { return "'" + String(v).replace(/[\\']/g, '\\$&') + "'"; }

    /** Line breaks and tabs are written \n and \t, which PHP reads in double quotes only. */
    function phpText(v) { return /[\n\r\t]/.test(v) ? phpDouble(v) : phpSingle(v); }

    function phpDouble(v) {
        return '"' + String(v).replace(/[\\"$]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
    }

    var PHP_SYNTAX = { open: '[', close: ']', trailing: true, remark: P_REMARK, str: phpText, pair: function (name, v) { return phpSingle(name) + ' => ' + v; } };

    function readPhp(text) {
        var doc = { text: text, entries: [], boxes: [], others: 0, syntax: PHP_SYNTAX, notes: dict(), locale: '' };
        var pos = 0;
        var fail = function (why, p) { throw Refused(why, lineOf(text, p === undefined ? pos : p)); };
        var ws = function () { pos += at(P_WS, text, pos)[0].length; };
        var code = function () {
            var m = /^[^\s,;()[\]]{1,40}(?:\([^()\n]{0,40}\))?/.exec(text.slice(pos, pos + 100));
            fail(pos >= text.length ? 'The file ends too early.' : '“' + (m ? m[0] : text[pos]) + '” is PHP code. Only texts and lists of texts can be read here, so this file is left alone.');
        };
        var literal = function () {
            var q = text[pos];
            var start = pos;
            var out = '';
            pos++;
            for (;;) {
                var c = text[pos];
                if (c === undefined) fail('This text is not closed: ' + short(text.slice(start)), start);
                if (c === q) { pos++; return out; }
                if (q === '"' && (c === '$' && /[A-Za-z_{\x7f-\uffff]/.test(text[pos + 1] || '') || c === '{' && text[pos + 1] === '$')) {
                    fail('There is a variable inside this text (' + short(/^\{?\$\{?\w*/.exec(text.slice(pos))[0]) + '). Only fixed texts can be read, so this file is left alone.');
                }
                if (c !== '\\') { out += c; pos++; continue; }
                var n = text[pos + 1];
                if (q === "'") { if (n === "'" || n === '\\') { out += n; pos += 2; } else { out += c; pos++; } continue; }
                var m = at(/\\(?:u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{1,2})|([0-7]{1,3}))/y, text, pos);
                if (m) {
                    var number = parseInt(m[1] || m[2] || m[3], m[3] ? 8 : 16);
                    // \xC3\xA9 are bytes, not characters: two of them make one letter, and nothing here can say which.
                    if (!m[1] && number > 127) fail('This text has a letter written as bytes (' + m[0] + '). Write the letter itself.');
                    if (number > 0x10ffff) fail('There is no such character: ' + m[0]);
                    out += String.fromCodePoint(number);
                    pos += m[0].length;
                } else if (Object.prototype.hasOwnProperty.call(P_ESC, n)) { out += P_ESC[n]; pos += 2; } else { out += c; pos++; }
            }
        };
        /** 'a' . "b": one text in pieces. */
        var string = function () {
            var start = pos;
            var q = text[pos];
            var out = literal();
            var end = pos;
            for (;;) {
                ws();
                if (text[pos] !== '.') break;
                pos++;
                ws();
                if (text[pos] !== "'" && text[pos] !== '"') code();
                out += literal();
                end = pos;
            }
            pos = end;
            return { value: out, start: start, end: end, put: q === '"' ? phpDouble : /[\n\t]/.test(text.slice(start, end)) ? phpSingle : phpText };
        };
        var isBox = function () { return text[pos] === '[' ? 1 : (at(P_ARRAY, text, pos) || [''])[0].length; };
        var isString = function () { return text[pos] === "'" || text[pos] === '"'; };
        var box = function (path) {
            if (path.length > MAX_DEPTH) fail('This file is nested too deeply.');
            var end = text[pos] === '[' ? ']' : ')';
            pos += isBox();
            var b = { path: path, list: false, items: [], open: pos, close: 0 };
            var next = 0;
            var keyed = false;
            doc.boxes.push(b);
            ws();
            while (text[pos] !== end) {
                var start = pos;
                var name = null;
                var held = null;
                var isKey = false;
                if (isString()) {
                    held = string();
                    ws();
                    if (text.substr(pos, 2) === '=>') { name = safeName(held.value, text, start); isKey = true; } else pos = held.end;
                } else {
                    var num = at(P_NUM, text, pos);
                    if (num && !isBox()) {
                        pos += num[0].length;
                        ws();
                        if (text.substr(pos, 2) === '=>') { name = String(parseInt(num[0], 10)); next = parseInt(num[0], 10) + 1; isKey = true; } else pos = start;
                    }
                }
                if (isKey) { pos += 2; keyed = true; ws(); held = null; } else name = String(next++);
                var here = path.concat(name);
                if (held) doc.entries.push({ path: here, value: held.value, start: held.start, end: held.end, put: held.put });
                else if (isString()) {
                    var s = string();
                    doc.entries.push({ path: here, value: s.value, start: s.start, end: s.end, put: s.put });
                } else if (isBox()) box(here);
                else {
                    var m = at(P_WORD, text, pos) || at(P_NUM, text, pos);
                    if (!m) code();
                    if (/^null$/i.test(m[0])) doc.entries.push({ path: here, value: '', start: pos, end: pos + m[0].length, put: phpText });
                    else doc.others++;
                    pos += m[0].length;
                }
                var item = { name: name, start: start, end: pos, comma: -1 };
                b.items.push(item);
                ws();
                if (text[pos] === ',') { pos++; item.comma = pos; ws(); } else if (text[pos] !== end) code();
            }
            b.list = !keyed && b.items.length > 0;
            b.close = pos;
            pos++;
        };
        if (!at(P_HEAD, text, pos)) fail('The file has to start with “<?php”.');
        pos += 5;
        ws();
        var strict = at(P_STRICT, text, pos);
        if (strict) { pos += strict[0].length; ws(); }
        var ret = at(P_RETURN, text, pos);
        if (!ret) code();
        pos += ret[0].length;
        ws();
        if (!isBox()) code();
        box([]);
        ws();
        if (text[pos] !== ';') code();
        pos++;
        ws();
        var tail = at(P_TAIL, text, pos);
        if (tail) pos += tail[0].length;
        if (pos < text.length) code();
        doc.unit = unitOf(text, doc.boxes[0], '    ');
        return doc;
    }

    // ── YAML ─────────────────────────────────────────────────────────────────

    var Y_NUMBER = /^(?:[-+]?(?:\d[\d_,]*)?(?:\.\d*)?(?:[eE][-+]?\d+)?|0x[0-9a-fA-F]+|0o?[0-7]+|[-+]?\.(?:inf|nan)|\d{4}-\d\d?-\d\d?.*|\d+(?::\d\d)+)$/i;
    var Y_WORD = /^(?:true|false|null|~|yes|no|on|off|y|n)$/i;
    var Y_ESC = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };

    function yamlDouble(v) {
        return '"' + String(v).replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r')
            .replace(/[\x00-\x1f\x7f\x85\u2028\u2029\ufeff]/g, hex4) + '"';
    }

    function yamlPlainOk(v) {
        return /^[\p{L}\p{N}_/(.+]/u.test(v) && !/[\s]$|[\x00-\x1f\x7f\x85\u2028\u2029\ufeff]|:(?=\s|$)|\s#/.test(v) && !Y_NUMBER.test(v) && !Y_WORD.test(v) && !/^\.{3}/.test(v);
    }

    function yamlKey(k) { return /^[A-Za-z_][\w.-]*$/.test(k) && !Y_WORD.test(k) ? k : yamlDouble(k); }

    /** indent: the spaces a line of the text gets when it takes several lines. */
    function yamlValue(v, style, indent, eol) {
        var body = v.replace(/\n$/, '');
        var many = body.indexOf('\n') !== -1;
        if ((style === '|' || style === '>' || many && !style) && body && !/^[\s]|[\r\t\x00-\x08]|\n[ \t]+(?=\n|$)/.test(body) && !/\n$/.test(body)) {
            return (many || style !== '>' ? '|' : '>') + (v === body ? '-' : '') + eol + body.split('\n').map(function (l) { return l ? indent + l : ''; }).join(eol);
        }
        if (style === "'" && !/[\x00-\x1f\x7f\x85\u2028\u2029]/.test(v)) return "'" + v.replace(/'/g, "''") + "'";
        if (style !== '"' && style !== "'" && yamlPlainOk(v)) return v;
        return yamlDouble(v);
    }

    function readYaml(text, rails) {
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', yaml: true };
        var lines = [];
        var eol = eolOf(text);
        for (var p = 0; p <= text.length;) {
            var e = lineEnd(text, p);
            lines.push({ start: p, end: e });
            var nl = text.indexOf('\n', e);
            if (nl === -1) break;
            p = nl + 1;
        }
        var i = 0;
        var fail = function (why, n) { throw Refused(why, (n === undefined ? i : n) + 1); };
        var raw = function (n) { return text.slice(lines[n].start, lines[n].end); };
        var blank = function (n) { return /^[ \t]*(?:#.*)?$/.test(raw(n)); };
        /** To the next line that says something; its column, or -1 at the end. */
        var next = function () {
            while (i < lines.length && blank(i)) i++;
            if (i >= lines.length) return -1;
            if (lines[i].col === undefined) {
                var m = /^( *)(\t?)/.exec(raw(i));
                if (m[2]) fail('YAML does not allow tabs at the start of a line. Use spaces.');
                if (/^\.\.\.\s*$/.test(raw(i))) { i++; if (next() !== -1) fail('There is more than one document in this file.'); return -1; }
                if (/^---(?:\s|$)/.test(raw(i))) fail('There is more than one document in this file.');
                lines[i].col = m[1].length;
            }
            return lines[i].col;
        };
        var restIsQuiet = function (pos, n) {
            var tail = text.slice(pos, lines[n].end);
            if (!/^[ \t]*(?:\s#.*)?$/.test(tail)) fail('This is not expected here: ' + short(tail.trim()), n);
        };
        var lineAt = function (pos, from) { var n = from; while (n + 1 < lines.length && lines[n + 1].start <= pos) n++; return n; };
        var fold = function (s) { // line breaks inside quotes and in plain texts of several lines
            return s.replace(/[ \t]*\r?\n((?:[ \t]*\r?\n)*)[ \t]*/g, function (m, more) { return more ? '\n'.repeat(more.split('\n').length - 1) : ' '; });
        };

        /** A quoted text at pos, maybe over several lines. */
        var quoted = function (pos) {
            var q = text[pos];
            var re = q === "'" ? /'(?:[^']|'')*'/y : /"[^"\\]*(?:\\[\s\S][^"\\]*)*"/y;
            var m = at(re, text, pos);
            if (!m) fail('This text is not closed: ' + short(text.slice(pos)));
            var body = m[0].slice(1, -1);
            var value;
            if (q === "'") value = fold(body).replace(/''/g, "'");
            else {
                value = body.replace(/\\\r?\n[ \t]*/g, '\\\0').replace(/[^\\\n]*(?:\\[\s\S][^\\\n]*)*(?:\n|$)/g, function (x) { return x; });
                value = fold(value).replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([\s\S]))/g, function (all, x, u, U, c) {
                    if (x || u || U) { var n = parseInt(x || u || U, 16); if (n > 0x10ffff) fail('There is no such character: ' + all); return u ? String.fromCharCode(n) : String.fromCodePoint(n); }
                    if (c === '\0') return '';
                    if (!Object.prototype.hasOwnProperty.call(Y_ESC, c)) fail('“\\' + c + '” means nothing in YAML. Write \\\\ for a backslash.');
                    return Y_ESC[c];
                });
            }
            return { value: value, end: pos + m[0].length };
        };

        var add = function (path, value, start, end, style, col) {
            // Nothing can follow a text of several lines, so one with a remark behind it stays on its line.
            var shared = style !== '|' && style !== '>' && text.slice(end, lineEnd(text, end)).trim() !== '';
            doc.entries.push({ path: path, value: value, start: start, end: end, put: function (v) { return yamlValue(v, shared && v.indexOf('\n') !== -1 ? '"' : style, ' '.repeat(Math.max(col, 0) + 2), eol); } });
        };

        /** The value that starts at pos on line i. col = the column of the key or dash it belongs to. */
        var scalar = function (path, pos, col) {
            var c = text[pos];
            if (c === '&' || c === '*') fail('“' + short(text.slice(pos, lines[i].end)) + '” points to another place in the file. Write the text itself, then add the file again.');
            if (c === '!') fail('“' + short(text.slice(pos, lines[i].end)) + '” is a YAML tag, which cannot be read here.');
            if (c === '@' || c === '`' || c === '%') fail('A text that starts with “' + c + '” needs quotes in YAML.');
            if (c === '|' || c === '>') { block(path, pos, col); return; }
            if (c === '[' || c === '{') { flow(path, pos, col); return; }
            if (c === "'" || c === '"') {
                var q = quoted(pos);
                add(path, q.value, pos, q.end, c, col);
                i = lineAt(q.end - 1, i);
                restIsQuiet(q.end, i);
                i++;
                return;
            }
            // A plain text: to the end of the line or a remark, and on over further-indented lines.
            var cut = function (n, from) { var s = text.slice(from, lines[n].end); var k = s.search(/\s#/); return (k === -1 ? s : s.slice(0, k)).replace(/\s+$/, ''); };
            var end = pos + cut(i, pos).length;
            var first = i;
            var stop = text.slice(end, lines[i].end).trim() !== '';
            if (/:(?=\s|$)/.test(text.slice(pos, end))) fail('A text with “: ” in it needs quotes in YAML.');
            i++;
            while (!stop && i < lines.length) {
                var j = i;
                while (j < lines.length && /^\s*$/.test(raw(j))) j++;
                if (j >= lines.length || blank(j) || /^ */.exec(raw(j))[0].length <= col) break;
                var from = lines[j].start + /^\s*/.exec(raw(j))[0].length;
                var part = cut(j, from);
                if (/:(?=\s|$)/.test(part)) fail('This line is indented further than its key allows: ' + short(part), j);
                end = from + part.length;
                stop = text.slice(end, lines[j].end).trim() !== '';
                i = j + 1;
            }
            var value = fold(text.slice(pos, end));
            if (first === i - 1) {
                if (/^(?:null|~)$/i.test(value)) { add(path, '', pos, end, '"', col); return; }
                if (/^(?:true|false)$/i.test(value) || Y_NUMBER.test(value) || rails && (/^(?:yes|no|on|off)$/i.test(value) || /^:\w+$/.test(value))) { doc.others++; return; }
            }
            add(path, value, pos, end, '', col);
        };

        var block = function (path, pos, col) {
            var m = /^([|>])(?:([1-9])([+-])?|([+-])([1-9])?)?[ \t]*(?:\s#.*)?$/.exec(text.slice(pos, lines[i].end));
            if (!m) fail('This is not expected here: ' + short(text.slice(pos, lines[i].end)));
            var chomp = m[3] || m[4] || '';
            var given = m[2] || m[5];
            var width = given ? Math.max(col, 0) + Number(given) : 0;
            var got = [];
            var last = i;
            var n = i + 1;
            for (; n < lines.length; n++) {
                var l = raw(n);
                var own = /^ */.exec(l)[0].length;
                if (/^\s*$/.test(l)) { got.push(width && l.length > width ? l.slice(width) : ''); continue; }
                if (!width) { if (own <= col) break; width = own; }
                if (own < width) { if (own > col && !/^\s*#/.test(l)) fail('This line is indented less than the text it belongs to.', n); break; }
                got.push(l.slice(width));
                last = n;
            }
            var tail = got.length;
            while (tail && got[tail - 1] === '') tail--;
            var body = got.slice(0, tail);
            var value;
            if (m[1] === '|') value = body.join('\n');
            else {
                value = '';
                body.forEach(function (l, k) {
                    if (!k) { value = l || '\n'; return; }
                    var before = body[k - 1];
                    var fixed = /^[ \t]/.test(l);
                    // Empty lines are line breaks; one break between two ordinary lines is a space.
                    if (l === '') { value += '\n'; return; }
                    var kept = body.slice(0, k).reverse().filter(function (x) { return x !== ''; })[0] || '';
                    if (before === '') value += (fixed || /^[ \t]/.test(kept)) ? '\n' + l : l;
                    else value += (fixed || /^[ \t]/.test(before) ? '\n' : ' ') + l;
                });
            }
            if (body.length && chomp !== '-') value += chomp === '+' ? '\n'.repeat(got.length - tail + 1) : '\n';
            add(path, value, pos, lines[last].end, m[1], col);
            i = n;
        };

        /** [a, b] and {a: b}: left as they are; only an empty {} can be filled. */
        var flow = function (path, pos, col) {
            var depth = 0;
            var at_ = pos;
            for (;; at_++) {
                var c = text[at_];
                if (c === undefined) fail('This list is not closed: ' + short(text.slice(pos)));
                if (c === '"' || c === "'" && /[\s,[{:]/.test(text[at_ - 1])) { at_ = quoted(at_).end - 1; continue; }
                if (c === '[' || c === '{') depth++;
                if ((c === ']' || c === '}') && !--depth) break;
            }
            var body = text.slice(pos, at_ + 1);
            i = lineAt(at_, i);
            restIsQuiet(at_ + 1, i);
            if (/^\{\s*\}$/.test(body)) doc.boxes.push({ path: path, list: false, items: [], col: col + 2, open: pos, close: at_ + 1, empty: true });
            else doc.others++;
            i++;
        };

        /** What stands at column col of line i. */
        var node = function (path, col, parent) {
            if (path.length > MAX_DEPTH) fail('This file is nested too deeply.');
            var s = text.slice(lines[i].start + col, lines[i].end);
            if (/^-(?:\s|$)/.test(s)) seq(path, col);
            else if (keyAt(lines[i].start + col, false)) map(path, col);
            else scalar(path, lines[i].start + col, parent);
        };

        /** {name, end} when a key stands here: end is after its colon. */
        var keyAt = function (pos, must) {
            var s = text.slice(pos, lines[i].end);
            if (/^\?(?:\s|$)/.test(s)) fail('A key with “?” cannot be read here.');
            if (/^[\[{&*!|>%@`]/.test(s) && must) fail('“' + short(s) + '” cannot be a key here.');
            if (s[0] === '"' || s[0] === "'") {
                var end = at(s[0] === "'" ? /'(?:[^'\n]|'')*'/y : /"[^"\\\n]*(?:\\.[^"\\\n]*)*"/y, text, pos);
                var colon = end && /^\s*:(?=\s|$)/.exec(text.slice(pos + end[0].length, lines[i].end));
                if (colon) return { name: safeName(quoted(pos).value, text, pos), end: pos + end[0].length + colon[0].length };
            } else {
                var k = s.search(/:(?=\s|$)/);
                var hash = s.search(/\s#/);
                if (k > 0 && (hash === -1 || hash > k) && !/^[\[{&*!|>%@`]/.test(s)) {
                    var name = s.slice(0, k).replace(/\s+$/, '');
                    if (name === '<<') fail('“<<” takes texts from another place in the file. Write the texts themselves, then add the file again.');
                    return { name: safeName(name, text, pos), end: pos + k + 1 };
                }
            }
            if (must) fail('A key with “:” was expected here: ' + short(s));
            return null;
        };

        var after = function (path, pos, col, dash) {
            var from = pos + /^[ \t]*/.exec(text.slice(pos, lines[i].end))[0].length;
            if (from < lines[i].end && !(text[from] === '#' && from > pos)) {
                var inner = from - lines[i].start;
                if (dash && (/^-(?:\s|$)/.test(text.slice(from, lines[i].end)) || keyAt(from, false))) { lines[i].col = inner; node(path, inner, col); } else scalar(path, from, col);
                return;
            }
            var was = i;
            i++;
            var c = next();
            if (c > col || !dash && c === col && /^-(?:\s|$)/.test(raw(i).slice(c))) { node(path, c, col); return; }
            // Nothing: a text that is not written yet.
            doc.entries.push({ path: path, value: '', start: pos, end: pos, put: function (v) { return ' ' + yamlValue(v, '', ' '.repeat(col + 2), eol); } });
            if (c === -1) i = Math.max(i, was + 1);
        };

        var lastEnd = function () { var n = i - 1; while (n > 0 && blank(n)) n--; return lines[n].end; };

        var map = function (path, col) {
            var b = { path: path, list: false, items: [], col: col, open: lines[i].start, close: 0 };
            doc.boxes.push(b);
            do {
                var k = keyAt(lines[i].start + col, true);
                after(path.concat(k.name), k.end, col, false);
                b.items.push({ name: k.name, end: lastEnd() });
                if (doc.entries.length > MAX_ENTRIES) fail('There are too many texts in this file.');
            } while (next() === col && !/^-(?:\s|$)/.test(raw(i).slice(col)));
            if (next() > col) fail('This line is indented differently than the ones above it.');
        };

        var seq = function (path, col) {
            var b = { path: path, list: true, items: [], col: col, open: lines[i].start, close: 0 };
            doc.boxes.push(b);
            do {
                var name = String(b.items.length);
                after(path.concat(name), lines[i].start + col + 1, col, true);
                b.items.push({ name: name, end: lastEnd() });
            } while (next() === col && /^-(?:\s|$)/.test(raw(i).slice(col)));
            if (next() > col) fail('This line is indented differently than the ones above it.');
        };

        while (i < lines.length && blank(i)) i++;
        if (i < lines.length && /^%/.test(raw(i))) fail('A YAML file that starts with “%” cannot be read here.');
        if (i < lines.length && /^---[ \t]*(?:#.*)?$/.test(raw(i))) i++;
        var col = next();
        if (col === -1) doc.boxes.push({ path: [], list: false, items: [], col: 0, open: text.length, close: text.length, empty: true, root: true });
        else {
            node([], col, -1);
            if (next() !== -1) fail('This line is indented differently than the ones above it.');
            if (!doc.boxes.length || doc.boxes[0].path.length) fail('The file has to hold keys with texts.', 0);
        }
        return doc;
    }

    function insertYaml(doc, path, value, after, inList) {
        var text = doc.text;
        var eol = eolOf(text);
        var box;
        var i = path.length - 1;
        for (; i >= 0; i--) {
            box = doc.boxes.filter(function (b) { return b.path.length === i && b.path.every(function (p, n) { return p === path[n]; }); })[0];
            if (box) break;
        }
        if (!box) throw Refused('There is no place for “' + short(path.join('.')) + '” in this file.');
        var rest = path.slice(i);
        if (box.items.some(function (x) { return x.name === rest[0]; })) rest = [rest.join('.')];
        var out = '';
        rest.forEach(function (name, n) {
            var pad = ' '.repeat(box.col + n * 2);
            out += eol + pad + (box.list && !n || inList && n && n === rest.length - 1 ? '-' : yamlKey(name) + ':');
            if (n === rest.length - 1) out += ' ' + yamlValue(value, '', pad + '  ', eol);
        });
        if (box.empty) {
            var lead = box.root ? (text && !/\n$/.test(text) ? eol : '') : '';
            return splice(text, [{ start: box.open, end: box.close, text: box.root ? lead + out.slice(eol.length) + eol : out }]).replace(/[ \t]+(?=\r?\n)/g, function (m) { return m; });
        }
        var x = box.items.filter(function (n) { return n.name === after; })[0] || box.items[box.items.length - 1];
        return splice(text, [{ start: x.end, end: x.end, text: out }]);
    }

    // ── gettext PO ───────────────────────────────────────────────────────────

    var C_ESC = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '"': '"', '\\': '\\', "'": "'", '?': '?' };

    function poString(v, eol) {
        var q = function (s) { return '"' + s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"'; };
        if (!/\n./.test(v)) return q(v);
        return '""' + eol + v.match(/[^\n]*\n|[^\n]+$/g).map(q).join(eol);
    }

    /** The name of a PO text here: its context and its text. */
    function poKey(ctx, id) { return (ctx ? ctx + ' | ' : '') + id; }

    function readPo(text) {
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', units: [] };
        var eol = eolOf(text);
        var pos = 0;
        var unit = null;
        var field = null;
        var fresh = function (start) { return { start: start, end: start, ctx: '', id: null, plural: null, strs: [], note: [], flags: null, fuzzy: false }; };
        var decode = function (s, p) {
            return s.replace(/\\(?:x([0-9a-fA-F]{2})|([0-7]{1,3})|([\s\S]))/g, function (m, x, o, c) {
                if (x || o) { var n = parseInt(x || o, x ? 16 : 8); if (n > 127) throw Refused('This text has a letter written as bytes (' + m + ').', lineOf(text, p)); return String.fromCharCode(n); }
                return Object.prototype.hasOwnProperty.call(C_ESC, c) ? C_ESC[c] : m;
            });
        };
        var close = function () {
            if (unit && unit.id !== null) {
                if (!unit.strs.length) throw Refused('“' + short(unit.id) + '” has no msgstr.', lineOf(text, unit.start));
                doc.units.push(unit);
            }
            unit = null;
            field = null;
        };
        while (pos < text.length) {
            var end = lineEnd(text, pos);
            var line = text.slice(pos, end);
            var nl = text.indexOf('\n', end);
            var m;
            if (/^\s*$/.test(line)) { if (unit && unit.strs.length) close(); field = null; }
            else if (line[0] === '#') {
                if (unit && unit.strs.length) close();
                if (line[1] !== '~') {
                    unit = unit || fresh(pos);
                    if (line[1] === '.') unit.note.push(line.slice(2).trim());
                    if (line[1] === ',') { unit.flags = { start: pos, end: nl === -1 ? end : nl + 1, text: line }; unit.fuzzy = unit.fuzzy || /\bfuzzy\b/.test(line); }
                }
            } else if ((m = /^(\s*(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d)\])?)\s+)"((?:[^"\\]|\\.)*)"\s*$/.exec(line))) {
                if (unit && unit.strs.length && !/^msgstr/.test(m[2])) close();
                unit = unit || fresh(pos);
                field = { start: pos + m[1].length, end: pos + line.replace(/\s+$/, '').length, value: decode(m[4], pos), n: m[3] === undefined ? -1 : Number(m[3]), kind: m[2].replace(/\[.*/, '') };
                if (field.kind === 'msgstr') {
                    if (unit.id === null) throw Refused('There is a msgstr without a msgid.', lineOf(text, pos));
                    unit.strs.push(field);
                } else if (field.kind === 'msgid') unit.id = field.value;
                else if (field.kind === 'msgctxt') unit.ctx = field.value;
                else unit.plural = field.value;
                unit.end = field.end;
            } else if ((m = /^\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(line)) && field) {
                field.value += decode(m[1], pos);
                field.end = pos + line.replace(/\s+$/, '').length;
                if (field.kind === 'msgid') unit.id = field.value;
                else if (field.kind === 'msgctxt') unit.ctx = field.value;
                else if (field.kind === 'msgid_plural') unit.plural = field.value;
                unit.end = field.end;
            } else throw Refused('This is not a line of a PO file: ' + short(line.trim()), lineOf(text, pos));
            if (nl === -1) break;
            pos = nl + 1;
        }
        close();
        doc.units.forEach(function (u) {
            if (u.id === '' && !u.ctx) {
                var head = u.strs[0].value;
                var l = /^Language:[ \t]*(\S+)/im.exec(head);
                if (l) doc.locale = l[1];
                var set = /charset=([\w-]+)/i.exec(head);
                if (set && !/^(?:utf-?8|us-ascii|ascii|charset)$/i.test(set[1])) throw Refused('This file is written in ' + set[1] + '. Save it as UTF-8, then add it again.');
                return;
            }
            var key = poKey(u.ctx, u.id);
            u.strs.forEach(function (s) {
                var name = u.plural === null ? key : key + ' [' + Math.max(s.n, 0) + ']';
                var flags = u.flags && u.flags.text.replace(/,\s*fuzzy\b/, '').replace(/^#\s*$/, '');
                doc.entries.push({
                    path: [name], start: s.start, end: s.end, value: u.fuzzy ? '' : s.value, put: function (v) { return poString(v, eol); },
                    meta: { ctx: u.ctx, id: u.id, plural: u.plural, n: s.n }, text: s.n > 0 ? u.plural : u.id,
                    // gettext does not use a text marked fuzzy: writing it is confirming it.
                    also: u.fuzzy ? [{ start: u.flags.start, end: flags ? u.flags.start + u.flags.text.length : u.flags.end, text: flags }] : null,
                });
                var note = u.note.join(' ');
                if (u.fuzzy && s.value) note = (note ? note + '. ' : '') + 'The file has an unconfirmed text, which the website does not use: “' + s.value + '”';
                if (note) doc.notes[name] = note;
            });
        });
        return doc;
    }

    function insertPo(doc, path, value, after, like) {
        var eol = eolOf(doc.text);
        var meta = (like && like.meta) || { ctx: '', id: path[0], plural: null, n: -1 };
        var q = function (s) { return poString(s, eol); };
        var had = doc.units.filter(function (u) { return u.id === meta.id && u.ctx === meta.ctx; })[0];
        if (had) {
            if (meta.n < 0) throw Refused('“' + short(meta.id) + '” has more than one form in this file.');
            return splice(doc.text, [{ start: had.end, end: had.end, text: eol + 'msgstr[' + meta.n + '] ' + q(value) }]);
        }
        var out = (meta.ctx ? 'msgctxt ' + q(meta.ctx) + eol : '') + 'msgid ' + q(meta.id) + eol;
        if (meta.plural === null) out += 'msgstr ' + q(value) + eol;
        else { out += 'msgid_plural ' + q(meta.plural) + eol; for (var n = 0; n <= Math.max(meta.n, 1); n++) out += 'msgstr[' + n + '] ' + (n === meta.n ? q(value) : '""') + eol; }
        var x = after && doc.units.filter(function (u) { return after === poKey(u.ctx, u.id) || after.indexOf(poKey(u.ctx, u.id) + ' [') === 0; })[0];
        if (x) return splice(doc.text, [{ start: x.end, end: x.end, text: eol + eol + out.slice(0, -eol.length) }]);
        return doc.text.replace(/\s*$/, '') + (doc.text.trim() ? eol + eol : '') + out;
    }

    // ── Apple .strings ───────────────────────────────────────────────────────

    function appleString(v) { return '"' + String(v).replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r') + '"'; }

    function readStrings(text) {
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', ends: dict() };
        var pos = 0;
        var remark = '';
        var fail = function (why) { throw Refused(why, lineOf(text, pos)); };
        var ws = function () {
            for (;;) {
                var m = at(/\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\//y, text, pos);
                if (!m) return;
                if (m[0][0] === '/') remark = m[0].replace(/^\/[/*]+\s*|\s*\*+\/$/g, '').trim();
                else if (/\n\s*\n/.test(m[0])) remark = '';
                pos += m[0].length;
            }
        };
        var string = function () {
            var m = at(/"[^"\\]*(?:\\[\s\S][^"\\]*)*"/y, text, pos);
            if (!m) {
                var bare = at(/[\w./:$-]+/y, text, pos);
                if (!bare) fail('A text in quotes was expected here: ' + short(text.slice(pos)));
                pos += bare[0].length;
                return bare[0];
            }
            pos += m[0].length;
            return m[0].slice(1, -1).replace(/\\(?:[Uu]([0-9a-fA-F]{4})|([0-7]{1,3})|([\s\S]))/g, function (all, u, o, c) {
                if (u) return String.fromCharCode(parseInt(u, 16));
                if (o) return String.fromCharCode(parseInt(o, 8));
                return Object.prototype.hasOwnProperty.call(C_ESC, c) ? C_ESC[c] : c;
            });
        };
        ws();
        while (pos < text.length) {
            var note = remark;
            var from = pos;
            var key = safeName(string(), text, from);
            ws();
            if (text[pos] !== '=') fail('There is no “=” after “' + short(key) + '”.');
            pos++;
            ws();
            if (text[pos] === '{' || text[pos] === '(' || text[pos] === '<') fail('This file holds more than texts. Only “key” = “text”; lines can be read.');
            var start = pos;
            var value = string();
            doc.entries.push({ path: [key], value: value, start: start, end: pos, put: appleString });
            if (note && !/^no comment provided/i.test(note)) doc.notes[key] = note;
            ws();
            if (text[pos] !== ';') fail('There is no “;” after “' + short(key) + '”.');
            pos++;
            var rest = at(/[ \t]*(?:\/\/[^\r\n]*|\/\*[^\r\n]*?\*\/)/y, text, pos);
            doc.ends[key] = pos + (rest ? rest[0].length : 0);
            remark = '';
            if (rest) pos += rest[0].length;
            ws();
        }
        return doc;
    }

    /** One line per text: after the one it follows elsewhere, else at the end. */
    function insertLine(doc, line, after) {
        var eol = eolOf(doc.text);
        var end = after === undefined ? undefined : doc.ends[after];
        if (end !== undefined) return splice(doc.text, [{ start: end, end: end, text: eol + line }]);
        return doc.text + (doc.text && !/\n$/.test(doc.text) ? eol : '') + line + eol;
    }

    // ── Java .properties ─────────────────────────────────────────────────────

    function propEscape(s, ascii) {
        s = s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/\f/g, '\\f');
        return ascii ? s.replace(/[^\x20-\x7e]/g, hex4) : s;
    }

    function propValue(v, ascii) { return propEscape(String(v), ascii).replace(/^ /, '\\ '); }

    function propKey(k, ascii) { return propEscape(k, ascii).replace(/[ =:]/g, '\\$&').replace(/^[#!]/, '\\$&'); }

    function readProperties(text, encoding) {
        // Old Java reads this file as Latin-1: letters outside it are written \u00e9, which every Java understands.
        var ascii = encoding === 'latin1' || !/[^\x00-\x7f]/.test(text);
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', ends: dict(), ascii: ascii };
        var pos = 0;
        var remark = '';
        var decode = function (s, p) {
            return s.replace(/\\(?:u([0-9a-fA-F]{4})|(\r?\n)[ \t\f]*|([\s\S]))/g, function (m, u, nl, c) {
                if (u) return String.fromCharCode(parseInt(u, 16));
                if (nl) return '';
                if (c === 'u') throw Refused('“' + short(s.slice(s.indexOf('\\u'))) + '” needs four digits after \\u.', lineOf(text, p));
                return { n: '\n', t: '\t', r: '\r', f: '\f' }[c] || c;
            });
        };
        while (pos < text.length) {
            var start = pos + /^[ \t\f]*/.exec(text.slice(pos, lineEnd(text, pos)))[0].length;
            var end = lineEnd(text, start);
            var c = text[start];
            if (start === end) remark = '';
            else if (c === '#' || c === '!') remark = (remark ? remark + ' ' : '') + text.slice(start + 1, end).trim();
            else {
                while (end < text.length && /(?:^|[^\\])(?:\\\\)*\\$/.test(text.slice(start, end))) end = lineEnd(text, text.indexOf('\n', end) + 1);
                var m = at(/((?:\\[\s\S]|[^\\\s=:])*)((?:[ \t\f]|\\\r?\n[ \t\f]*)*[=:]?(?:[ \t\f]|\\\r?\n[ \t\f]*)*)/y, text, start);
                var key = safeName(decode(m[1], start), text, start);
                var from = Math.min(start + m[0].length, end);
                var bare = !/[=: \t\f]/.test(m[2]);
                doc.entries.push({ path: [key], value: decode(text.slice(from, end), from), start: from, end: end, put: (function (b) { return function (v) { return (b ? '=' : '') + propValue(v, ascii); }; })(bare) });
                doc.ends[key] = end;
                if (remark) doc.notes[key] = remark;
                remark = '';
            }
            var nl = text.indexOf('\n', end);
            if (nl === -1) break;
            pos = nl + 1;
        }
        return doc;
    }

    // ── Android strings.xml ──────────────────────────────────────────────────

    var X_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    var X_TAG = /<\/?[a-zA-Z][^<>]*>/;

    function xmlDecode(s) {
        return s.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g, function (m, x, d, n) {
            if (n) return Object.prototype.hasOwnProperty.call(X_ENT, n) ? X_ENT[n] : m;
            var c = parseInt(x || d, x ? 16 : 10);
            return c > 0x10ffff ? m : String.fromCodePoint(c);
        });
    }

    function xmlAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

    /** Android's own rules inside a text: \' \n \u00e9, white space shrinks unless in "quotes". */
    function androidDecode(inner) {
        var out = '';
        var quote = false;
        inner.split(/(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\/?[a-zA-Z][^<>]*>)/).forEach(function (part, n) {
            if (n % 2) {
                if (part.indexOf('<!--') === 0) return;
                if (part.indexOf('<![CDATA[') !== 0) { out += part; return; }
                part = part.slice(9, -3);
            } else part = xmlDecode(part);
            for (var i = 0; i < part.length; i++) {
                var c = part[i];
                if (c === '\\') {
                    var u = at(/\\u([0-9a-fA-F]{4})/y, part, i);
                    if (u) { out += String.fromCharCode(parseInt(u[1], 16)); i += 5; continue; }
                    var e = part[++i];
                    out += e === 'n' ? '\n' : e === 't' ? '\t' : e === undefined ? '' : e === '\n' ? '' : e;
                } else if (c === '"') quote = !quote;
                else if (!quote && /\s/.test(c) && c !== '\u00a0') { if (!/ $/.test(out)) out += ' '; } else out += c;
            }
        });
        return inner.indexOf('"') === -1 ? out.replace(/^ | $/g, '') : out;
    }

    /** kind: 'cdata', 'escaped' (tags written as &lt;b&gt;) or ''. */
    function androidEncode(v, kind) {
        var text = function (s) {
            s = s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
            return kind === 'cdata' ? s : s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        };
        var out = kind ? text(v) : v.split(/(<\/?[a-zA-Z][^<>]*>)/).map(function (p, n) { return n % 2 ? p : text(p); }).join('');
        out = out.replace(/^[@?]/, '\\$&');
        if (/^ | $|  /.test(v)) out = '"' + out + '"';
        return kind === 'cdata' ? '<![CDATA[' + out.replace(/]]>/g, ']]]]><![CDATA[>') + ']]>' : out;
    }

    function readAndroid(text) {
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', ends: dict(), groups: dict(), close: -1 };
        var pos = 0;
        var remark = '';
        var fail = function (why) { throw Refused(why, lineOf(text, pos)); };
        var open = /<([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
        var attrs = function (s) { var o = dict(); s.replace(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, function (m, k, a, b) { o[k] = xmlDecode(a === undefined ? b : a); return m; }); return o; };
        var quiet = function () {
            for (;;) {
                var m = at(/\s+|<!--[\s\S]*?-->/y, text, pos);
                if (!m) return;
                if (m[0][0] === '<') remark = m[0].slice(4, -3).trim();
                else if (/\n\s*\n/.test(m[0])) remark = '';
                pos += m[0].length;
            }
        };
        /** From here to the closing tag of this element; its own kind may not be inside it. */
        var inner = function (tag) {
            var re = new RegExp('<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<!--[\\s\\S]*?-->|</' + tag.replace(/[.\\-]/g, '\\$&') + '\\s*>', 'g');
            re.lastIndex = pos;
            for (var m; (m = re.exec(text));) if (m[0][1] === '/') { var r = { start: pos, end: m.index, after: re.lastIndex }; return r; }
            return fail('<' + tag + '> is not closed.');
        };
        var push = function (name, meta, r) {
            var raw = text.slice(r.start, r.end);
            var kind = raw.indexOf('<![CDATA[') !== -1 ? 'cdata' : /&lt;\/?[a-z]/i.test(raw) ? 'escaped' : '';
            doc.entries.push({ path: [safeName(name, text, r.start)], value: androidDecode(raw), start: r.start, end: r.end, put: function (v) { return androidEncode(v, kind); }, meta: meta });
        };
        text = String(text);
        if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('A file with its own definitions (<!DOCTYPE>) cannot be read here.');
        var head = at(/\s*<\?xml[^>]*\?>/y, text, 0);
        if (head) pos = head[0].length;
        quiet();
        var root = at(open, text, pos);
        if (!root || root[1] !== 'resources') fail('The file has to start with <resources>.');
        pos += root[0].length;
        if (root[3]) fail('This file is empty. Write <resources></resources>.');
        for (;;) {
            quiet();
            if (at(/<\/resources\s*>/y, text, pos)) { doc.close = pos; break; }
            var note = remark;
            remark = '';
            var tag = at(open, text, pos);
            if (!tag) fail(pos >= text.length ? 'The file ends too early.' : 'This is not expected here: ' + short(text.slice(pos)));
            var from = pos;
            var a = attrs(tag[2]);
            pos += tag[0].length;
            if (tag[3]) { doc.others++; continue; }
            var r = inner(tag[1]);
            var name = a.name || '';
            if (a.translatable === 'false' || ['string', 'string-array', 'plurals'].indexOf(tag[1]) === -1 || !name) doc.others++;
            else if (tag[1] === 'string') { push(name, { tag: 'string', name: name }, r); if (note) doc.notes[name] = note; }
            else {
                var n = 0;
                var g = doc.groups[name] = { tag: tag[1], start: from, last: pos, indent: indentAt(text, from) + '    ' };
                for (;;) {
                    quiet();
                    if (pos >= r.end) break;
                    var it = at(open, text, pos);
                    if (!it || it[1] !== 'item') fail('Only <item> is expected here: ' + short(text.slice(pos)));
                    var q = tag[1] === 'plurals' ? attrs(it[2]).quantity || 'other' : String(n);
                    g.indent = indentAt(text, pos) || g.indent;
                    pos += it[0].length;
                    n++;
                    if (it[3]) { g.last = pos; continue; }
                    var x = inner('item');
                    push(name + '.' + q, { tag: tag[1], name: name, quantity: q }, x);
                    pos = g.last = x.after;
                }
            }
            pos = r.after;
            var rest = at(/[ \t]*<!--[^\r\n]*?-->(?=[ \t]*\r?\n)/y, text, pos);
            doc.ends[name] = pos + (rest ? rest[0].length : 0);
        }
        return doc;
    }

    function insertAndroid(doc, path, value, after, like) {
        var text = doc.text;
        var eol = eolOf(text);
        var meta = (like && like.meta && like.meta.tag && like.meta) || { tag: 'string', name: path[0] };
        var item = function (q) { return '<item' + (meta.tag === 'plurals' ? ' quantity="' + xmlAttr(q) + '"' : '') + '>' + androidEncode(value, '') + '</item>'; };
        var g = meta.tag !== 'string' && doc.groups[meta.name];
        if (g) return splice(text, [{ start: g.last, end: g.last, text: eol + g.indent + item(meta.quantity) }]);
        var line = '    <' + meta.tag + ' name="' + xmlAttr(meta.name) + '">'
            + (meta.tag === 'string' ? androidEncode(value, '') : eol + '        ' + item(meta.quantity) + eol + '    ') + '</' + meta.tag + '>';
        var end = after === undefined ? undefined : doc.ends[after] === undefined ? doc.ends[String(after).replace(/\.\w+$/, '')] : doc.ends[after];
        if (end !== undefined) return splice(text, [{ start: end, end: end, text: eol + line }]);
        var before = text.slice(0, doc.close).replace(/\s*$/, '').length;
        return splice(text, [{ start: before, end: doc.close, text: eol + line + eol }]);
    }

    // ── CSV ──────────────────────────────────────────────────────────────────

    var CSV_KEY = /^(?:keys?|alias(?:es)?|ids?|name|string ?id|text ?id)$/i;
    var CSV_NOTE = /^(?:context|description|notes?|comments?)$/i;

    function csvCell(v, sep, force) {
        v = String(v);
        return force || v.indexOf(sep) !== -1 || /["\r\n]|^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }

    function readCsv(text, localeOf) {
        var doc = { text: text, entries: [], boxes: [], others: 0, notes: dict(), locale: '', rows: [], columns: dict(), many: true };
        var first = text.slice(0, lineEnd(text, 0)).replace(/"[^"]*"/g, '');
        var count = function (c) { return first.split(c).length; };
        var sep = [',', ';', '\t'].sort(function (a, b) { return count(b) - count(a); })[0];
        doc.sep = sep;
        var pos = 0;
        while (pos < text.length) {
            var row = [];
            for (;;) {
                var start = pos;
                var m = text[pos] === '"' ? at(/"((?:[^"]|"")*)"/y, text, pos) : null;
                if (text[pos] === '"' && !m) throw Refused('A cell in quotes is not closed.', lineOf(text, pos));
                if (m) pos += m[0].length;
                else while (pos < text.length && text[pos] !== sep && text[pos] !== '\n' && text[pos] !== '\r') pos++;
                row.push({ start: start, end: pos, value: m ? m[1].replace(/""/g, '"') : text.slice(start, pos), quoted: !!m });
                if (text[pos] !== sep) break;
                pos++;
            }
            if (pos < text.length && !/[\r\n]/.test(text[pos])) throw Refused('There is text after a cell in quotes: ' + short(text.slice(pos)), lineOf(text, pos));
            if (row.length > 1 || row[0].value !== '') doc.rows.push(row);
            pos += text[pos] === '\r' && text[pos + 1] === '\n' ? 2 : 1;
        }
        var head = doc.rows[0] || [];
        var names = head.map(function (c) { return c.value.trim(); });
        doc.key = Math.max(0, names.findIndex(function (n) { return CSV_KEY.test(n); }));
        doc.note = names.findIndex(function (n) { return CSV_NOTE.test(n); });
        names.forEach(function (n, i) { var l = i === doc.key || i === doc.note ? '' : localeOf(n); if (l && !(l in doc.columns)) doc.columns[l] = i; });
        if (!Object.keys(doc.columns).length) throw Refused('The first row has to name the languages, for example: key,en,de', 1);
        doc.rows.slice(1).forEach(function (row) {
            var key = row[doc.key] ? row[doc.key].value : '';
            if (!key) return;
            safeName(key, text, row[0].start);
            if (doc.note !== -1 && row[doc.note] && row[doc.note].value) doc.notes[key] = row[doc.note].value;
            Object.keys(doc.columns).forEach(function (l) {
                var i = doc.columns[l];
                var c = row[i];
                var end = row[row.length - 1].end;
                doc.entries.push({
                    path: [key], locale: l, value: c ? c.value : '', start: c ? c.start : end, end: c ? c.end : end,
                    put: function (v) { return (c ? '' : sep.repeat(i - row.length + 1)) + csvCell(v, sep, c && c.quoted); },
                });
            });
        });
        return doc;
    }

    function insertCsv(doc, path, value, after, like, locale) {
        var eol = eolOf(doc.text);
        if (!(locale in doc.columns)) {
            // A language the table does not have yet: a column at the end of every row.
            var width = doc.rows[0].length;
            return insertCsv(readCsv(splice(doc.text, doc.rows.map(function (row, n) {
                var end = row[row.length - 1].end;
                return { start: end, end: end, text: doc.sep.repeat(width - row.length + 1) + (n ? '' : locale) };
            })), doc.localeOf), path, value, after, like, locale);
        }
        var had = doc.entries.filter(function (e) { return e.path[0] === path[0] && e.locale === locale; });
        if (had.length) return splice(doc.text, [{ start: had[0].start, end: had[0].end, text: had[0].put(value) }]);
        var cells = doc.rows[0].map(function (c, i) { return i === doc.key ? csvCell(path[0], doc.sep) : i === doc.columns[locale] ? csvCell(value, doc.sep) : ''; });
        return doc.text + (/\n$/.test(doc.text) ? '' : eol) + cells.join(doc.sep) + eol;
    }

    // ── New files ────────────────────────────────────────────────────────────

    /**
     * Boxes in boxes from [{path, value}], in their order. {"a": "x"} and {"a": {"b": "y"}} cannot be in one file:
     * the second is then written "a.b" beside the first, which is read as the same key.
     */
    function tree(items) {
        var node = function () { return { names: [], of: dict() }; };
        var root = node();
        var leaf = dict();
        var id = function (p) { return p.join('\u0000'); };
        items.forEach(function (x) { leaf[id(x.path)] = true; });
        items.forEach(function (x) {
            var here = root;
            for (var i = 0; i < x.path.length; i++) {
                var name = x.path[i];
                var last = i === x.path.length - 1;
                if (!last && leaf[id(x.path.slice(0, i + 1))]) { name = x.path.slice(i).join('.'); last = true; }
                if (!(name in here.of)) here.names.push(name);
                if (last) { here.of[name] = String(x.value); break; }
                if (!here.of[name] || typeof here.of[name] === 'string') here.of[name] = node();
                here = here.of[name];
            }
        });
        return root;
    }

    function isList(n) { return n.names.length > 0 && n.names.every(function (x, i) { return x === String(i); }); }

    function writeBoxes(node, syn, indent, unit) {
        if (typeof node === 'string') return syn.str(node);
        if (!node.names.length) return syn.open + syn.close;
        var list = isList(node);
        var inner = indent + unit;
        return (list ? '[' : syn.open) + '\n' + node.names.map(function (n) {
            var v = writeBoxes(node.of[n], syn, inner, unit);
            return inner + (list ? v : syn.pair(n, v));
        }).join(',\n') + (syn.trailing ? ',' : '') + '\n' + indent + (list ? ']' : syn.close);
    }

    function writeYaml(node, col) {
        var pad = ' '.repeat(col);
        var list = isList(node);
        return node.names.map(function (n) {
            var v = node.of[n];
            var head = pad + (list ? '-' : yamlKey(n) + ':');
            return typeof v === 'string' ? head + ' ' + yamlValue(v, '', pad + '  ', '\n') + '\n' : head + '\n' + writeYaml(v, col + 2);
        }).join('');
    }

    /**
     * A new file. items: [{path, value, note?, meta?, text?}]; code: the language as this type writes it.
     * CSV holds every language: items are then [{path, values: {code: text}}] and codes the columns.
     */
    function create(type, items, code, codes) {
        switch (type) {
            case 'laravel-json':
            case 'json-flat': {
                var flat = tree(items.map(function (x) { return { path: [x.path.join('.')], value: x.value }; }));
                return writeBoxes({ names: flat.names, of: flat.of }, jsonSyntax(''), '', type === 'laravel-json' ? '    ' : '  ') + '\n';
            }
            case 'json':
                return writeBoxes(tree(items), jsonSyntax(''), '', '  ') + '\n';
            case 'arb':
                return writeBoxes(tree([{ path: ['@@locale'], value: code }].concat(items.map(function (x) { return { path: [x.path.join('_').replace(/\W+/g, '_')], value: x.value }; }))), jsonSyntax(''), '', '  ') + '\n';
            case 'laravel-php':
                return '<?php\n\nreturn ' + writeBoxes(tree(items), PHP_SYNTAX, '', '    ') + ';\n';
            case 'yaml-rails':
                return items.length ? writeYaml(tree(items.map(function (x) { return { path: [code].concat(x.path), value: x.value }; })), 0) : yamlKey(code) + ': {}\n';
            case 'yaml':
                return writeYaml(tree(items), 0);
            case 'po': {
                var doc = { text: 'msgid ""\nmsgstr ""\n"Language: ' + code + '\\n"\n"MIME-Version: 1.0\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n"Content-Transfer-Encoding: 8bit\\n"\n', units: [] };
                return doc.text + groupPo(items).map(function (u) {
                    var out = '\n' + (u.note ? '#. ' + u.note.replace(/\s*\n\s*/g, ' ') + '\n' : '') + (u.ctx ? 'msgctxt ' + poString(u.ctx, '\n') + '\n' : '') + 'msgid ' + poString(u.id, '\n') + '\n';
                    if (u.plural === null) return out + 'msgstr ' + poString(u.strs[0] || '', '\n') + '\n';
                    out += 'msgid_plural ' + poString(u.plural, '\n') + '\n';
                    for (var n = 0; n < Math.max(u.strs.length, 2); n++) out += 'msgstr[' + n + '] ' + poString(u.strs[n] || '', '\n') + '\n';
                    return out;
                }).join('');
            }
            case 'strings':
                return items.map(function (x) { return (x.note ? '/* ' + x.note.replace(/\*\//g, '* /') + ' */\n' : '') + appleString(x.path.join('.')) + ' = ' + appleString(x.value) + ';\n'; }).join('');
            case 'properties':
                return items.map(function (x) { return (x.note ? '# ' + propEscape(x.note, true) + '\n' : '') + propKey(x.path.join('.'), true) + '=' + propValue(x.value, true) + '\n'; }).join('');
            case 'android': {
                var out = { text: '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n' };
                var lines = [];
                var groups = dict();
                items.forEach(function (x) {
                    var m = x.meta && x.meta.tag && x.meta.tag !== 'string' ? x.meta : null;
                    if (!m) { lines.push('    <string name="' + xmlAttr(x.path.join('.')) + '">' + androidEncode(x.value, '') + '</string>\n'); return; }
                    var g = groups[m.name];
                    if (!g) { g = groups[m.name] = { tag: m.tag, items: [] }; lines.push(g); g.name = m.name; }
                    g.items.push('        <item' + (m.tag === 'plurals' ? ' quantity="' + xmlAttr(m.quantity) + '"' : '') + '>' + androidEncode(x.value, '') + '</item>\n');
                });
                return out.text.replace('</resources>', function () {
                    return lines.map(function (l) { return typeof l === 'string' ? l : '    <' + l.tag + ' name="' + xmlAttr(l.name) + '">\n' + l.items.join('') + '    </' + l.tag + '>\n'; }).join('') + '</resources>';
                });
            }
            case 'csv':
                return ['key'].concat(codes).join(',') + '\n' + items.map(function (x) {
                    return [csvCell(x.path.join('.'), ',')].concat(codes.map(function (c) { return csvCell(x.values[c] || '', ','); })).join(',') + '\n';
                }).join('');
            default:
                throw Refused('There is no such type: ' + type);
        }
    }

    function groupPo(items) {
        var out = [];
        var by = dict();
        items.forEach(function (x) {
            var m = x.meta && typeof x.meta.id === 'string' ? x.meta : { ctx: '', id: x.path.join('.'), plural: null, n: -1 };
            var k = m.ctx + '\u0004' + m.id;
            var u = by[k];
            if (!u) { u = by[k] = { ctx: m.ctx, id: m.id, plural: m.plural, strs: [], note: x.note || '' }; out.push(u); }
            u.strs[Math.max(m.n, 0)] = String(x.value);
        });
        return out;
    }

    // ── The one way in ───────────────────────────────────────────────────────

    /**
     * Every text of a file. localeOf: a function that says which language a word means ('' = none), for CSV.
     * @returns {{text, entries: [{path, value, locale?}], boxes, others, notes, locale}} others = values that are no texts
     */
    function read(type, text, opts) {
        var o = opts || {};
        if (typeof text !== 'string') throw Refused('This is not a text file.');
        if (text.length > MAX_FILE) throw Refused('This file is larger than 2 MB.');
        if (text.indexOf('\0') !== -1) throw Refused('This is not a text file.');
        var doc;
        switch (type) {
            case 'laravel-php': doc = readPhp(text); break;
            case 'laravel-json':
            case 'json':
            case 'json-flat': doc = readJson(text, false); break;
            case 'arb': doc = readJson(text, true); break;
            case 'yaml': doc = readYaml(text, false); break;
            case 'yaml-rails': doc = readYaml(text, true); break;
            case 'po': doc = readPo(text); break;
            case 'strings': doc = readStrings(text); break;
            case 'properties': doc = readProperties(text, o.encoding); break;
            case 'android': doc = readAndroid(text); break;
            case 'csv': doc = readCsv(text, o.localeOf || function () { return ''; }); doc.localeOf = o.localeOf; break;
            default: throw Refused('There is no such type: ' + type);
        }
        if (doc.entries.length > MAX_ENTRIES) throw Refused('There are too many texts in this file.');
        doc.type = type;
        doc.opts = o;
        return doc;
    }

    /** The file with these texts changed: [{entry, value}], entries of this doc. */
    function change(doc, list) {
        var all = [];
        list.forEach(function (x) { all.push({ start: x.entry.start, end: x.entry.end, text: x.entry.put(String(x.value)) }); (x.entry.also || []).forEach(function (s) { if (!all.some(function (y) { return y.start === s.start && y.end === s.end; })) all.push(s); }); });
        return splice(doc.text, all);
    }

    /** The file with one text more. path: as in the file; after: the name of the text it goes behind; like: the same text in another file; inList: it is a place in a list there. */
    function insert(doc, path, value, after, like, locale, inList) {
        value = String(value);
        var last = after ? after[after.length - 1] : undefined;
        switch (doc.type) {
            case 'yaml':
            case 'yaml-rails': return insertYaml(doc, path, value, last, inList);
            case 'po': return insertPo(doc, path, value, last, like);
            case 'strings': return insertLine(doc, appleString(path.join('.')) + ' = ' + appleString(value) + ';', last);
            case 'properties': return insertLine(doc, propKey(path.join('.'), doc.ascii) + '=' + propValue(value, doc.ascii), last);
            case 'android': return insertAndroid(doc, path, value, last, like);
            case 'csv': return insertCsv(doc, path, value, last, like, locale);
            default: return insertBox(doc, path, value, last, inList);
        }
    }

    // ── Bytes ────────────────────────────────────────────────────────────────

    /** A file as it is on the disk -> {text, encoding, bom}. */
    function decode(bytes, type) {
        var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (b.length > MAX_FILE * 2) throw Refused('This file is larger than 2 MB.');
        var wide = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : '';
        if (wide) return { text: new TextDecoder(wide).decode(b), encoding: wide, bom: true };
        var bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
        try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8', bom: bom }; } catch (e) { /* not UTF-8 */ }
        if (type !== 'properties') throw Refused('This file is not UTF-8. Save it as UTF-8, then add it again.');
        var s = '';
        for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
        return { text: s, encoding: 'latin1', bom: false };
    }

    function encode(text, encoding, bom) {
        var i;
        if (encoding === 'utf-16le' || encoding === 'utf-16be') {
            var out = new Uint8Array(text.length * 2 + 2);
            var big = encoding === 'utf-16be';
            var put = function (n, c) { out[n * 2] = big ? c >> 8 : c & 255; out[n * 2 + 1] = big ? c & 255 : c >> 8; };
            put(0, 0xfeff);
            for (i = 0; i < text.length; i++) put(i + 1, text.charCodeAt(i));
            return out;
        }
        if (encoding === 'latin1') { var l = new Uint8Array(text.length); for (i = 0; i < text.length; i++) l[i] = text.charCodeAt(i); return l; }
        return new TextEncoder().encode((bom ? '\ufeff' : '') + text);
    }

    var api = { read: read, change: change, insert: insert, create: create, decode: decode, encode: encode, Refused: Refused, X_TAG: X_TAG, MAX_FILE: MAX_FILE };
    globalThis.RevmaAdminFormats = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
