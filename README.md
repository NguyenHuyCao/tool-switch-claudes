# tool-switch-claudes

Công cụ chạy trên Windows để dùng **nhiều tài khoản Claude Code trên cùng một máy** mà vẫn **dùng chung lịch sử phiên và memory**. Khi một tài khoản hết giới hạn, bạn mở lại đúng phiên đó bằng tài khoản khác.

- `kc.ps1` / `kc.cmd`: mỗi tài khoản là một hồ sơ (`a` = `~/.claude`, các hồ sơ khác = `~/.claude-<tên>`). Mỗi hồ sơ đăng nhập riêng; các thư mục `projects`, `agents`, `commands`, `skills` được nối (junction) về `~/.claude`.
- `ui/`: trang quản lý phiên chạy ở `http://127.0.0.1:4717`. Trang liệt kê mọi phiên, cho biết phiên nào đang chạy, phiên nào **hết giới hạn và giờ reset** (kèm thông báo Windows), và có nút mở tiếp ở terminal, chuyển phiên vào app desktop, Git, thư mục.
- **Chuyển phiên theo cả cây:** nút "Chuyển sang app" chuyển cả cây phiên (cha, con, cháu, nhánh tách, nhận ra qua `spawnedFrom` / `forkedFromSessionId`), kèm việc chờ (`backlog`) và tin nhắn đang chờ gửi (`waiting-input`) của các phiên đó. Phiên được đặt đúng tổ chức mà app hiển thị cho tài khoản đích. Trước khi chuyển, trang hỏi lại kèm danh sách phiên sẽ đi cùng. Việc chuyển chạy như một giao dịch: ghi hết ở đích và kiểm tra, rồi mới xoá ở nguồn; lỗi giữa chừng thì trả lại như cũ. Có bản sao trong `backups/chuyen-phien`. Tool từ chối nếu còn phiên nào trong cây đang chạy.
- `restart-app.ps1`: khởi động lại app Claude desktop sau khi chuyển phiên (`-Mode stop|start` để chỉ tắt / chỉ mở).
- **App desktop — tài khoản đã lưu** (trên trang quản lý): đổi tài khoản của app desktop bằng một nút. Khi bấm, tool tắt app, lưu đăng nhập đang mở (khoá `oauth:*` trong `config.json` và file `Network/Cookies`, vẫn ở dạng mã hoá của máy) vào `~/.kc-vault/desktop/<mã tài khoản>/`, nạp bản lưu của tài khoản đích, **dồn mọi phiên của app về tài khoản đích** rồi mở lại app. Vì vậy phiên luôn hiện đủ, dù đang ở tài khoản nào. Thêm tài khoản mới: bấm “Đăng xuất & thêm tài khoản”, đăng nhập trong app, rồi bấm “Lưu tài khoản + đồng bộ phiên”. Trước mỗi lần đổi có bản sao đăng nhập (`~/.kc-vault/desktop/_truoc-khi-doi`, giữ 5 bản) và bản sao danh sách phiên (`backups/dong-bo-phien`, giữ 20 bản); lỗi giữa chừng thì tự trả lại như cũ.

## Cài đặt

Cần Node.js 18+ và Claude Code (lệnh `claude`, hoặc bản đi kèm app desktop).

```bat
git clone https://github.com/NguyenHuyCao/tool-switch-claudes.git "%USERPROFILE%\claude-switch"
```

## Cách dùng

```bat
%USERPROFILE%\claude-switch\kc.cmd setup b           :: tạo hồ sơ b (1 lần)
%USERPROFILE%\claude-switch\kc.cmd login b           :: gõ /login, đăng nhập tài khoản thứ hai
%USERPROFILE%\claude-switch\kc.cmd ui                :: mở trang quản lý phiên
%USERPROFILE%\claude-switch\kc.cmd b --resume <id>   :: mở tiếp một phiên bằng tài khoản b
%USERPROFILE%\claude-switch\kc.cmd autostart on      :: tự bật trang quản lý khi đăng nhập Windows
```

Test: `node --test ui/limit.test.mjs ui/desktop-accounts.test.mjs` (phần đổi tài khoản chạy trên thư mục giả, không đụng app thật).

## An toàn

- Server chỉ nghe ở `127.0.0.1`. Mọi thao tác có tác dụng phụ đều cần mã khoá riêng của máy (`ui/.token`, tự sinh, không đưa lên git).
- Không mở hoặc chuyển một phiên đang chạy (hay một cây còn phiên đang chạy), để hai nơi không ghi chồng lên một lịch sử.
- Tool không đọc, không giải mã, không chia sẻ mật khẩu hay token đăng nhập; mỗi tài khoản tự `/login`. Phần đổi tài khoản app chỉ chép nguyên khối dữ liệu đăng nhập (đã mã hoá bằng khoá của máy) sang `~/.kc-vault`, nằm ngoài repo và chỉ dùng được trên máy này.
- Chỉ nhận thư mục `~/.claude-<tên>` do kc tạo (có file `.kc-profile`, junction dùng chung hoặc đã đăng nhập); thư mục của chương trình khác trùng tiền tố (vd `~/.claude-code-gui`) bị bỏ qua.
- Tool **không tự động đổi tài khoản** khi hết giới hạn, chỉ báo cho bạn. Điều khoản dùng Claude cho người dùng cá nhân (mục 3) cấm vượt qua các biện pháp bảo vệ của dịch vụ. Hãy tự đọc điều khoản trước khi dùng nhiều tài khoản.
