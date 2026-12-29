// Read-only bridge for the old catalogue; never invokes a packer.
const fs = require('node:fs'), path = require('node:path');
const [id, dest] = process.argv.slice(2);
if (!/^(?:[1-9]|[1-9]\d|100)$/.test(id) || !dest?.endsWith('.html'))
    throw Error('仅支持预览单关。多关请分别上传通用 HTML。');
const src = path.join(__dirname, '../build/通用HTML', 'DiamondGo-L' + id.padStart(3,'0') + '.html');
fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
