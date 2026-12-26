// Gửi thử mọi loại mail tới MỘT địa chỉ: node tools/send-all-mail.js ban@email.com
const fs = require('fs');
const path = require('path');

for (const name of ['.env.local', '.env']) {
  const f = path.join(__dirname, '..', name);
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}

const to = process.argv[2];
if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to || '')) {
  console.error('Cách dùng: node tools/send-all-mail.js ban@email.com');
  process.exit(1);
}
if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
  console.error('Thiếu SMTP_USER / SMTP_PASS trong .env.local');
  process.exit(1);
}

const Mail = require('../api/_mail');
const sample = {
  name: 'Giáo viên mẫu', username: 'gv.mau', code: '123456', minutes: 15, method: 'Ứng dụng xác thực (TOTP)',
  oldCode: 'ma.cu', newEmail: 'email.moi@example.com', device: 'Chrome trên Windows (mẫu)', place: 'Hồ Chí Minh, VN (mẫu)',
  time: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
};

(async () => {
  const list = Object.keys(Mail.EVENTS);
  let ok = 0;
  for (const [i, ev] of list.entries()) {
    const sent = await Mail.send(to, ev, sample);
    if (sent) ok++;
    console.log((i + 1) + '/' + list.length, ev, sent ? 'OK' : 'LỖI');
    await new Promise(r => setTimeout(r, 1500));
  }
  console.log('Đã gửi ' + ok + '/' + list.length + ' tới ' + to);
  process.exit(ok === list.length ? 0 : 1);
})();