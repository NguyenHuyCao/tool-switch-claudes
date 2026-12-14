# tool-switch-claudes

Công cụ chạy trên Windows để dùng **nhiều tài khoản Claude Code trên cùng một máy** mà vẫn **dùng chung lịch sử phiên và memory**. Khi một tài khoản hết giới hạn, bạn mở lại đúng phiên đó bằng tài khoản khác.

- `kc.ps1` / `kc.cmd`: mỗi tài khoản là một hồ sơ (`a` = `~/.claude`, các hồ sơ khác = `~/.claude-<tên>`). Mỗi hồ sơ đăng nhập riêng; các thư mục `projects`, `agents`, `commands`, `skills` được nối (junction) về `~/.claude`.
- `ui/`: trang quản lý phiên chạy ở `http://127.0.0.1:4717`. Trang liệt kê mọi phiên, cho biết phiên nào đang chạy, phiên nào **hết giới hạn và giờ reset** (kèm thông báo Windows), và có nút mở tiếp ở terminal, chuyển phiên vào app desktop, Git, thư mục.
- **Chỉ cần đăng nhập app:** ô chọn tài khoản của mỗi phiên có nhóm “Tài khoản app” (các tài khoản app đã lưu, mặc định là tài khoản app đang mở). Chọn ở đó thì “Chuyển sang app” chạy được mà không cần hồ sơ terminal. Các nút terminal (“Mở ở terminal”, “Phiên mới ở đây”, “Chép lệnh”) chỉ bật khi tài khoản đó có hồ sơ terminal, hoặc khi chọn một hồ sơ terminal.
- **Chuyển phiên theo cả cây:** nút "Chuyển sang app" chuyển cả cây phiên (cha, con, cháu, nhánh tách, nhận ra qua `spawnedFrom` / `forkedFromSessionId`), kèm việc chờ (`backlog`) và tin nhắn đang chờ gửi (`waiting-input`) của các phiên đó. Phiên được đặt đúng tổ chức mà app hiển thị cho tài khoản đích. Trước khi chuyển, trang hỏi lại kèm danh sách phiên sẽ đi cùng. Việc chuyển chạy như một giao dịch: ghi hết ở đích và kiểm tra, rồi mới xoá ở nguồn; lỗi giữa chừng thì trả lại như cũ. Có bản sao trong `backups/chuyen-phien`. Tool từ chối nếu còn phiên nào trong cây đang chạy.
- `restart-app.ps1`: khởi động lại app Claude desktop sau khi chuyển phiên (`-Mode stop|start` để chỉ tắt / chỉ mở).
- **App desktop — tài khoản đã lưu** (trên trang quản lý): đổi tài khoản của app desktop bằng một nút. Khi bấm, tool tắt app, lưu đăng nhập đang mở (khoá `oauth:*` trong `config.json` và file `Network/Cookies`, vẫn ở dạng mã hoá của máy) vào `~/.kc-vault/desktop/<mã tài khoản>/`, nạp bản lưu của tài khoản đích, **dồn mọi phiên của app về tài khoản đích** rồi mở lại app. Vì vậy phiên luôn hiện đủ, dù đang ở tài khoản nào. Thêm tài khoản mới: bấm “Đăng xuất & thêm tài khoản”, đăng nhập trong app, rồi bấm “Lưu tài khoản + đồng bộ phiên”. Trước mỗi lần đổi có bản sao đăng nhập (`~/.kc-vault/desktop/_truoc-khi-doi`, giữ 5 bản) và bản sao danh sách phiên (`backups/dong-bo-phien`, giữ 20 bản); lỗi giữa chừng thì tự trả lại như cũ.

  Tool tự lưu lại đăng nhập mỗi 15 giây khi app đang chạy (token vừa làm mới, hoặc vừa đăng nhập tài khoản mới). **Vừa đăng nhập tài khoản mới (hoặc đăng nhập lại sau Log out) mà còn phiên ở tài khoản khác thì tool tự đồng bộ**: tắt app, dồn phiên về tài khoản vừa đăng nhập rồi mở lại, có thông báo Windows. Nếu app đang có phiên chạy, tool không cắt ngang mà chỉ nhắc bấm “Đồng bộ phiên”. **Đừng bấm Log out trong app**: Log out huỷ đăng nhập ở máy chủ, khiến bản lưu hết dùng được. Tài khoản đó sẽ hiện "Cần đăng nhập lại"; bấm "Chuyển sang + đăng nhập" để dồn phiên sẵn sang rồi đăng nhập lại một lần.
- **Hạn mức từng tài khoản:** mỗi thẻ tài khoản (app và terminal) có thanh % đã dùng của khung **5 giờ** và **7 ngày**, giờ reset và biểu đồ 7 ngày. Số lấy từ file `plan-usage-history.json` mà app desktop tự ghi: **tool không gọi mạng, không dùng token đăng nhập, không tốn lượt**. App chỉ ghi số cho tài khoản đang mở, nên số của tài khoản khác có nhãn "số cũ"; khung 5 giờ đã qua thì tự coi là về 0%. Kèm theo:
  - thông báo Windows khi một tài khoản dùng tới 80%, 95% hoặc hết;
  - gợi ý tài khoản còn nhiều lượt nhất (nút chuyển app sang một chạm) khi tài khoản đang mở sắp hết hoặc có phiên bị dừng;
  - cảnh báo tốn lượt khi tiếp tục một phiên dài (≥ 50k token ngữ cảnh) ở tài khoản khác: bộ nhớ đệm không dùng chung giữa các tài khoản nên lượt đầu đọc lại toàn bộ ngữ cảnh. Nên `/compact` trước.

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

Test: `node --test ui/limit.test.mjs ui/desktop-accounts.test.mjs ui/usage.test.mjs` (phần đổi tài khoản chạy trên thư mục giả, không đụng app thật).

## An toàn

- Server chỉ nghe ở `127.0.0.1`. Mọi thao tác có tác dụng phụ đều cần mã khoá riêng của máy (`ui/.token`, tự sinh, không đưa lên git).
- Không mở hoặc chuyển một phiên đang chạy (hay một cây còn phiên đang chạy), để hai nơi không ghi chồng lên một lịch sử.
- Tool không đọc, không giải mã, không chia sẻ mật khẩu hay token đăng nhập; mỗi tài khoản tự `/login`. Phần đổi tài khoản app chỉ chép nguyên khối dữ liệu đăng nhập (đã mã hoá bằng khoá của máy) sang `~/.kc-vault`, nằm ngoài repo và chỉ dùng được trên máy này.
- Chỉ nhận thư mục `~/.claude-<tên>` do kc tạo (có file `.kc-profile`, junction dùng chung hoặc đã đăng nhập); thư mục của chương trình khác trùng tiền tố (vd `~/.claude-code-gui`) bị bỏ qua.
- Tool **không tự động đổi tài khoản** khi hết giới hạn, chỉ báo cho bạn. Điều khoản dùng Claude cho người dùng cá nhân (mục 3) cấm vượt qua các biện pháp bảo vệ của dịch vụ. Hãy tự đọc điều khoản trước khi dùng nhiều tài khoản.
