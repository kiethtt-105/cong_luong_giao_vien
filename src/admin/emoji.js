/* Bảng emoji hay dùng (142 biểu tượng). Thêm mục: "emoji tên gọi", ngăn nhau bằng dấu ; */
const EMOJI_GROUPS = [
  ['Lịch & giờ', '📅 lịch;🗓️ lịch tháng;📆 ngày;⏰ báo thức nhắc giờ;⏱️ bấm giờ;⏳ chờ hạn;🕒 đồng hồ;🔔 chuông thông báo;🔁 lặp lại;📍 địa điểm ghim;🎉 sự kiện lễ;🏖️ nghỉ phép'],
  ['Lương & tiền', '💰 lương túi tiền;💵 tiền mặt;💳 thẻ thanh toán;🧾 hóa đơn biên lai;🏦 ngân hàng;💸 chi tiền;🪙 xu;📈 tăng biểu đồ;📉 giảm biểu đồ;📊 thống kê báo cáo;🧮 bàn tính;🎁 quà thưởng;🏆 cúp giải thưởng;🥇 hạng nhất;💎 kim cương;🛒 mua hàng'],
  ['Dạy học', '📚 sách tài liệu;📖 giáo trình;📓 vở;📝 ghi chú đăng ký;✏️ bút chì sửa;🖊️ bút;🎓 tốt nghiệp đào tạo;🏫 trường cơ sở;🧑‍🏫 giáo viên;🧑‍🎓 học viên;👥 lớp nhóm;🧠 tư duy;💡 ý tưởng mẹo;🔬 khoa học;🧪 thí nghiệm;📐 thước ê ke;🎨 mỹ thuật;🎵 âm nhạc;🧩 ghép hình;🎯 mục tiêu KPI'],
  ['Công nghệ', '💻 laptop code;🖥️ máy tính;📱 điện thoại;⌨️ bàn phím;🖱️ chuột;🤖 robot robotics;🎮 game;🌐 web trang mạng;🔗 liên kết link;☁️ đám mây drive;💾 lưu;🔌 cắm điện;🔋 pin;📡 ăng ten;🛰️ vệ tinh;🚀 phóng triển khai;⚙️ cài đặt;🧰 công cụ'],
  ['Tài liệu', '📁 thư mục;📂 mở thư mục;🗂️ hồ sơ phân loại;📄 trang tài liệu;📑 đánh dấu;📋 biểu mẫu danh sách;📌 ghim;📎 đính kèm;✂️ cắt;🖨️ in;🗃️ tủ hồ sơ;🗑️ thùng rác;📥 nhận tải về;📤 gửi tải lên;🔍 tìm kiếm;🔖 nhãn'],
  ['Liên hệ', '💬 nhắn tin chat;🗨️ trao đổi;📣 thông báo loa;📢 loa;📧 email;✉️ thư;📨 gửi thư;☎️ điện thoại bàn;📞 gọi hotline;🎥 họp video;📷 máy ảnh;🖼️ hình ảnh;🎤 micro;🎧 tai nghe hỗ trợ;🤝 hợp tác;🙋 hỏi đáp'],
  ['Trạng thái', '✅ xong đúng;☑️ đã chọn;❌ hủy sai;❗ quan trọng;❓ hỏi trợ giúp;⚠️ cảnh báo;🚫 cấm;⛔ dừng;🔒 khóa;🔓 mở khóa;🔑 chìa khóa mật khẩu;🛡️ bảo mật;⭐ sao yêu thích;🌟 nổi bật;🔥 nóng gấp;⚡ nhanh;🆕 mới;🔴 đỏ;🟡 vàng;🟢 xanh lá;🔵 xanh dương;➕ thêm;➡️ đi tới;🔄 làm mới đồng bộ'],
  ['Khác', '🏠 trang chủ;🏢 văn phòng;🚌 xe buýt cơ sở;🛵 xe máy;✈️ máy bay;🍱 cơm trưa;☕ cà phê;🍰 sinh nhật bánh;❤️ tim;👍 thích;👏 vỗ tay;😊 vui;🌱 mầm phát triển;🌈 cầu vồng;🩺 sức khỏe;🛠️ sửa chữa;🧭 hướng dẫn;🗺️ bản đồ;🚩 cờ mốc;🎈 bóng bay']
].map(([g, s]) => [g, s.split(';').map(x => { const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; })]);
