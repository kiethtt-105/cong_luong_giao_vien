// Sinh các trang tab từ src/main/html/index.html (khung chung). Chạy: node tools/gen-pages.js
// Sửa giao diện khung (dialog, thanh tab...) trong src/main/html/index.html rồi chạy lại lệnh này.
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src', 'main', 'html');
const tpl = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const PAGES = { cal: 'Lịch', up: 'Sắp tới', profile: 'Hồ sơ', recon: 'Đối soát' };
const clean = tpl.replace(/<body[^>]*>/, '<body data-page="home">');
fs.writeFileSync(path.join(SRC, 'index.html'), clean);
for (const [k, title] of Object.entries(PAGES)) {
  const html = clean
    .replace('<body data-page="home">', '<body data-page="' + k + '">')
    .replace(/<title>[^<]*<\/title>/, '<title>' + title + ' · Bảng Công Giáo Viên</title>');
  fs.writeFileSync(path.join(SRC, k + '.html'), html);
}
console.log('Đã tạo: index.html + ' + Object.keys(PAGES).map(k => k + '.html').join(', '));
