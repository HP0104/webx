/**
 * CẤU HÌNH QUẢNG CÁO WEB18P
 * 
 * Hệ thống 3 lớp chống Ad Blocker:
 * 
 * Lớp 1: ExoClick hiển thị bình thường (cho user không dùng ad blocker)
 * Lớp 2: Phát hiện ad blocker → hiện banner nhỏ trong slot nhờ user tắt
 * Lớp 3: Overlay toàn trang chặn truy cập cho đến khi user tắt ad blocker
 *         (AdBlockWall component trong App.jsx)
 */

export const ADS_CONFIG = {
  // Vị trí 1: Đầu trang (Multi format)
  slot1: {
    provider: 'exoclick',
    zoneId: '5983796',
    className: 'eas6a97888e38',
    width: '100%',
    height: 'auto',
    minHeight: '90px',
    altText: 'Quảng cáo ExoClick đầu trang',
  },

  // Vị trí 2: Cuối trang (Multi format)
  slot2: {
    provider: 'exoclick',
    zoneId: '5983812',
    className: 'eas6a97888e38',
    width: '100%',
    height: 'auto',
    minHeight: '90px',
    margin: '2rem auto 3rem',
    altText: 'Quảng cáo ExoClick cuối trang',
  },

  // Vị trí 1 - Bên phải (Banner 728x90)
  slot1_right: {
    provider: 'exoclick',
    zoneId: '5992208',
    className: 'eas6a97888e38',
    width: '100%',
    height: 'auto',
    minHeight: '90px',
    altText: 'Quảng cáo ExoClick đầu trang (phải)',
  },

  // Vị trí Sidebar: Dưới chatbox (Kích thước 300x250)
  sidebar: {
    provider: 'exoclick',
    zoneId: '5983814',
    className: 'eas6a97888e38',
    width: '100%',
    height: 'auto',
    minHeight: '250px',
    altText: 'Quảng cáo ExoClick sidebar dưới',
  },

  // Vị trí In-Stream Video (Pre-Roll đệm trước khi xem phim chính)
  preroll_video: {
    enabled: false, // Vô hiệu hóa pre-roll để tránh xung đột với iframe bên thứ ba và lỗi VAST popunder
    provider: 'vast',
    zoneId: '6022002',
    vastUrl: 'https://s.magsrv.com/v1/vast.php?idz=6022002',
    skipOffset: 5, // Cho phép bỏ qua sau 5 giây
    timeout: 3000, // Timeout an toàn 3s -> tự động vào phim
    altText: 'Quảng cáo tài trợ trước video',
  },

  // Vị trí Sidebar Video: Tắt VAST In-Stream trên trang không có video thật để tránh bị ExoClick đánh dấu trang rác
  // (Khi nào tạo Outstream Video zone riêng trên ExoClick thì thay vastUrl/zoneId và bật enabled: true)
  sidebar_video: {
    enabled: false,
    provider: 'vast',
    zoneId: '6022002',
    vastUrl: 'https://s.magsrv.com/v1/vast.php?idz=6022002',
    width: '100%',
    aspectRatio: '16/9',
    minHeight: '230px',
    altText: 'Video quảng cáo tài trợ',
  },

  // Vị trí Đầu trang đọc truyện: Tắt VAST In-Stream lặp vô hạn vì trang đọc truyện không có video nội dung thật
  manga_reader_video: {
    enabled: false,
    provider: 'vast',
    zoneId: '6040006',
    vastUrl: 'https://s.magsrv.com/v1/vast.php?idz=6040006',
    width: '100%',
    aspectRatio: '16/9',
    minHeight: '230px',
    altText: 'Video quảng cáo phát liên tục đầu trang truyện',
  },

  // Vị trí Đầu trang đọc truyện: Banner ExoClick
  manga_reader_banner: {
    provider: 'exoclick',
    zoneId: '5983796',
    className: 'eas6a97888e38',
    width: '100%',
    height: 'auto',
    minHeight: '90px',
    margin: '0 auto',
    altText: 'Quảng cáo banner đầu trang đọc truyện',
  },

  // Vị trí 3: Ở cuối trang (dự phòng cho banner ảnh tĩnh nếu dùng)
  slot3: {
    imageUrl: '', // Link ảnh banner (ví dụ: 'https://example.com/banner3.png')
    targetUrl: '', // Link liên kết khi người dùng click vào banner
    altText: 'Quảng cáo dự phòng',
  }
};

