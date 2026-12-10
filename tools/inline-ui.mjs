// Chạy từ gốc repo:  node tools/inline-ui.mjs
// Nguồn duy nhất là src/shared/js/ui.js (khối GV_FIXED). Script chép nó vào giữa <!--ui:start--> ... <!--ui:end--> của mọi trang trong src/main/html và src/admin/html.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ui = readFileSync(join(root, 'src/shared/js/ui.js'), 'utf8').trim().replace(/<\/script/gi, '<\\/script');
const re = /<!--ui:start-->[\s\S]*?<!--ui:end-->/;
let n = 0;
for (const d of ['src/main/html', 'src/admin/html']) {
  const dir = join(root, d);
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter(x => x.endsWith('.html'))) {
    const p = join(dir, f), h = readFileSync(p, 'utf8');
    if (!re.test(h)) continue;
    writeFileSync(p, h.replace(re, () => '<!--ui:start--><script>' + ui + '</script><!--ui:end-->'));
    n++;
  }
}
console.log('Đã cập nhật ' + n + ' trang');
