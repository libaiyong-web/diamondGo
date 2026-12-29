'use strict';
const assert = require('node:assert/strict'), zlib = require('node:zlib'), path = require('node:path');
const crypto = require('node:crypto');
const textExtensions = new Set(['.txt','.xml','.vsh','.fsh','.atlas','.tmx','.tsx','.json','.ExportJson','.plist','.fnt','.js','.zip']);
function payload(html) {
    const containers = [...html.matchAll(/<script\b[^>]*data-id="adapter-(zip|resource)-(\d+)"[^>]*>/g)];
    const compressed = [...html.matchAll(/<script\b[^>]*data-id="adapter-zip-\d+"[^>]*>\s*window\.__adapter_zip__\s*(=|\+=)\s*"([A-Za-z0-9+/=]+)";?\s*<\/script>/g)];
    let dictionary, format, compressedBytes;
    if (compressed.length) {
        assert.equal(containers.length, compressed.length, 'Mixed or malformed adapter containers');
        assert(containers.every((m,i)=>m[1]==='zip'&&Number(m[2])===i), 'Adapter container order differs');
        assert.equal(compressed[0][1], '='); assert(compressed.slice(1).every(m => m[1] === '+='));
        const encoded = compressed.map(m => m[2]).join('');
        const bytes = Buffer.from(encoded, 'base64'); assert.equal(bytes.toString('base64'), encoded, 'Invalid adapter Base64');
        dictionary = JSON.parse(zlib.inflateSync(bytes, { maxOutputLength: 128 * 1024 * 1024 }).toString('utf8'));
        format = 'adapter-deflate-json'; compressedBytes = bytes.length;
    } else {
        assert.equal(containers.length, 1, 'Expected exactly one direct resource container');
        const direct = html.match(/<script\b[^>]*data-id="adapter-resource-0"[^>]*>\s*window\.__adapter_resource__\s*=\s*([\s\S]*?);?\s*<\/script>/);
        assert(direct, 'Missing adapter resource container');
        dictionary = JSON.parse(direct[1].replace(/;\s*$/, '')); format = 'adapter-json';
    }
    assert(dictionary && typeof dictionary === 'object' && !Array.isArray(dictionary), 'Invalid resource dictionary');
    for (const [name, value] of Object.entries(dictionary)) {
        assert(name && !/[\\:#?\x00-\x1f]/.test(name) && name.split('/').every(p=>p && p!=='.' && p!=='..'), 'Invalid resource path');
        assert.equal(typeof value, 'string', 'Invalid resource value: ' + name);
    }
    return { dictionary, format, compressedBytes };
}
function resourceBytes(name, value) {
    if (textExtensions.has(path.extname(name))) return Buffer.from(value, 'utf8');
    const match = /^data:[^;,]+;base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
    assert(match, 'Expected binary data URL: ' + name);
    const bytes = Buffer.from(match[1], 'base64'); assert.equal(bytes.toString('base64'), match[1], 'Invalid resource Base64: ' + name);
    return bytes;
}
module.exports = { payload, resourceBytes, textExtensions };
