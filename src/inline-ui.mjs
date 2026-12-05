// Chạy trong thư mục chứa các file .html:  node inline-ui.mjs
// Nguồn duy nhất là js/ui.js (khối GV_FIXED). Script chép nó vào giữa <!--ui:start--> ... <!--ui:end--> của mọi trang.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const ui = readFileSync(join(dir, 'js/ui.js'), 'utf8').trim().replace(/<\/script/gi, '<\\/script');
const re = /<!--ui:start-->[\s\S]*?<!--ui:end-->/;
let n = 0;
for (const f of readdirSync(dir).filter(x => x.endsWith('.html'))) {
  const p = join(dir, f), h = readFileSync(p, 'utf8');
  if (!re.test(h)) continue;
  writeFileSync(p, h.replace(re, () => '<!--ui:start--><script>' + ui + '</script><!--ui:end-->'));
  n++;
}
console.log('Đã cập nhật ' + n + ' trang');
