# OwlShell

Một terminal cá nhân với thanh **nhóm** dọc bên trái, mỗi nhóm có dải tab riêng,
có cả nhóm cơ sở dữ liệu nằm cạnh các shell, và điều khiển từ xa các phiên làm
việc trên những máy khác của bạn qua một relay do chính bạn tự dựng.

**Linux và Windows.** Phiên bản 0.3.0. Electron + Vue 3 + xterm.js + node-pty.
Trang giới thiệu ở **[owlmobile-studio.github.io/OwlShell](https://owlmobile-studio.github.io/OwlShell/)**,
tài liệu thiết kế nằm trong [docs/](docs/README.md), và bản tiếng Anh là
[README.md](README.md).

---

## OwlShell là gì

OwlShell là terminal dành cho một người và những máy của chính người đó. Nó được
dựng quanh vài quyết định không thay đổi:

- **Không bao giờ có tài khoản.** Không đăng ký, không bảng người dùng, không
  danh tính phía máy chủ. Thiết bị là thứ duy nhất được xác thực.
- **Ưu tiên cục bộ.** Mọi thứ trừ điều khiển từ xa đều chạy ngoại tuyến, không
  cần mạng, không cần máy chủ.
- **Tự dựng, không phụ thuộc dịch vụ bên thứ ba.** Không phần thiết yếu nào phụ
  thuộc hạ tầng của một công ty. Relay chạy trên VPS của bạn và được coi là một
  mạng thù địch, không phải một phần của ứng dụng.
- **Phiên sống lâu hơn kết nối.** Gập laptop lại không giết tiến trình build
  đang chạy trên máy bàn.

---

## Tính năng

### Nhóm, tab và không gian làm việc

- Thanh **nhóm** dọc, mỗi nhóm có một thư mục và dải tab riêng.
- **Nhóm con**, **nhóm ẩn**, và **spaces** — các tập nhóm có tên, chuyển qua lại
  bằng `Ctrl+Shift+1…9`.
- **Hai nhóm cạnh nhau**, có đường kẻ để kéo đổi độ rộng; một nhóm cũng có thể
  mở trong cửa sổ riêng.
- **Ctrl+K** tìm nhóm, tab, bảng và collection.
- Kéo một tab sang nhóm khác. Đóng tab bằng nút chuột giữa.
- **Mở lại nơi làm việc:** những tab bạn để lại sẽ quay về, một shell và một
  explorer tự khởi động, còn tab đã đóng vẫn nằm đó dưới dạng thẻ để mở lại.
  Xem [workspace.md](docs/workspace.md).

### Terminal

Bốn loại tab, chung một mô hình bên dưới, nhờ vậy giao diện không bị chia đôi:

| Loại | Là gì |
|---|---|
| **Cục bộ** | một shell trên máy này, qua `node-pty` / ConPTY |
| **Sandbox** | một shell bên trong container Docker, chỉ trên Linux — [sandbox.md](docs/sandbox.md) |
| **Máy chủ SSH** | chính lệnh `ssh` của hệ thống chạy trên PTY, tới bất kỳ máy nào có `sshd` — [ssh.md](docs/ssh.md) |
| **Từ xa** | một phiên trên thiết bị đã ghép đôi với bạn — [remote-control.md](docs/remote-control.md) |

Xung quanh chúng:

- **Các lệnh trong scrollback** — `Ctrl+Up` / `Ctrl+Down` nhảy giữa các lệnh,
  `Ctrl+Shift+O` chép toàn bộ kết quả lệnh cuối, và chuột phải lên bất kỳ dòng
  nào của một lệnh cho phép chép lệnh đó, chép kết quả của nó, hoặc chạy lại.
  [commands.md](docs/commands.md)
- **Tìm trong tab** — `Ctrl+Shift+F`, tìm ngay khi gõ, mọi kết quả đều được tô
  sáng và đánh dấu trên thanh cuộn, hoạt động trong mọi tab, kể cả tab máy chủ
  và tab sandbox. [find.md](docs/find.md)
- **Scratchpad** — `Ctrl+Shift+J` mở một khung dưới terminal, dùng chung cho mọi
  tab và mọi nhóm: dán vào, sửa, rồi `Ctrl+Enter` để chạy trong tab đang có con
  trỏ. Không bao giờ ghi xuống đĩa. [scratchpad.md](docs/scratchpad.md)
- **Dán một ảnh** vào tab: OwlShell lưu ảnh ở nơi shell đó đọc được rồi gõ đường
  dẫn thay cho ảnh.

### Agent

OwlShell được dựng để mở cả ngày với Claude Code, Codex hoặc OpenCode làm việc
trong nhiều tab cùng lúc.

- **Thông báo khi một agent xong lượt** trong tab bạn đang không nhìn — thông
  báo của hệ thống, hoặc một toast khi cửa sổ đang ở trước. Mỗi tab agent được
  đặt tên một con vật để phân biệt khi có nhiều agent, và tab giữ một chấm xanh
  cho tới khi bạn quay lại. [notifications.md](docs/notifications.md)
- **Đã dùng hết bao nhiêu hạn mức**, hiển thị thành một thanh cho mỗi tài khoản
  ở đáy thanh nhóm, cho Claude Code và Codex. Cả hai cách hỏi đều không tốn
  token, và OwlShell không bao giờ đọc token đăng nhập. [usage.md](docs/usage.md)
- **Tiếp tục cuộc trò chuyện của agent** sau khi khởi động lại: một tab được mở
  lại, hoặc thẻ của một tab đã đóng, sẽ nối tiếp đúng cuộc trò chuyện đó. Claude
  Code, Codex và OpenCode 2. [resume.md](docs/resume.md)
- **Agent trong worktree riêng** — một bản sao của dự án trên nhánh riêng, để
  nhiều agent không ghi đè lên nhau. Tab hiện tên nhánh của nó và có sẵn
  **Changes**, **Merge…** và **Delete worktree…**. Không gì bị xoá tự động.
  [worktrees.md](docs/worktrees.md)

### Tệp và git

- Tab **explorer** cho thư mục của nhóm, và một **khung tệp** cạnh terminal: sửa
  tệp, hoặc đọc Markdown đã dựng hình.
- Tệp trên máy chủ qua **SFTP**, chạy trong một tiến trình riêng và tự kết thúc
  sau năm phút không dùng.
- **Git**: nhánh và chuyển nhánh, lịch sử, chi tiết một commit, và diff — kể cả
  một cửa sổ diff riêng.
- **Run**: những gì dự án có thể chạy, đọc ra từ thư mục mà không khởi động bất
  cứ thứ gì — script npm, Python, Docker Compose, Gradle, Maven, .NET, PHP, Go,
  Cargo, Ruby, Dart và các target của Make. `Ctrl+Shift+E`.

### Nhóm cơ sở dữ liệu

Một nhóm là nhóm Shell hoặc nhóm **Database**.
[group-types.md](docs/group-types.md), [mongodb.md](docs/mongodb.md)

- **PostgreSQL, MariaDB, MySQL và MongoDB**, mỗi kết nối trong một tiến trình
  riêng, có thể đi qua một máy chủ SSH đã lưu.
- **Xem** bảng và collection: hàng, bộ lọc, giá trị đầy đủ, cột kéo được tới độ
  rộng bạn muốn; **sửa hàng** rồi lưu một lượt.
- **Tab truy vấn** có gợi ý ngay khi gõ, có nút Cancel, và SQL được mã hoá khi
  lưu xuống đĩa. MongoDB nhận cả `db.users.find()` lẫn `SELECT`, và dựng
  aggregation theo từng bước.
- **Một agent ngay cạnh câu truy vấn** để viết SQL giúp bạn, chỉ đọc trừ khi
  nhóm cho phép khác đi.
- **Cấu trúc**: bảng, cột, chỉ mục, view, sequence, rule và collection.
- **Chép và so sánh** bảng hay collection giữa các cơ sở dữ liệu và giữa các
  sản phẩm, áp dụng phần khác nhau, hoặc lưu chúng thành SQL.
- **Xuất và nhập** CSV, JSON và SQL, dùng `pg_dump` / `mysqldump` khi hợp lý, và
  sao lưu, phục hồi cả cơ sở dữ liệu. Xuất một bảng, các hàng đang hiện trên
  màn hình, hoặc một câu truy vấn của bạn mà không chạy nó trong view — dữ liệu
  chảy thẳng ra tệp, nên số hàng là việc của máy chủ, không phải của máy bạn.
- **Người dùng và quyền** cho cả máy chủ SQL lẫn MongoDB.

### Điều khiển từ xa

Hai máy của chính bạn, cả hai đều sau NAT, mỗi máy điều khiển được máy kia qua
một relay trên VPS của bạn. [remote-control.md](docs/remote-control.md)

- Relay chỉ chuyển các khung dữ liệu mờ. Nó kết thúc lớp TLS ngoài và không bao
  giờ chạm lớp trong, nên chỉ thấy bản mã và thông tin định tuyến, không bao giờ
  thấy nội dung terminal.
- Tin cậy theo **từng cặp**, không bao giờ theo cả mạng lưới: chiếm được một
  thiết bị không đồng nghĩa chiếm được các thiết bị còn lại. Việc ghim chứng chỉ
  (pinning) chính là toàn bộ ranh giới an toàn.
- **Open here** mở một shell cục bộ mới trong cùng thư mục; **Control remotely**
  gắn vào đúng phiên đang chạy trên máy kia.
- Không phụ thuộc thư viện mã hoá nào: TLS 1.3 từ thư viện chuẩn của Node.

### An toàn

- **Mã PIN chính, tuỳ chọn** cho ứng dụng — chỉ chữ số hoặc ký tự bất kỳ, hỏi
  khi khởi động, khi bấm **Lock now**, và sau một khoảng không dùng nếu bạn
  chọn. Khi đang khoá, các chương trình vẫn chạy; chỉ cửa sổ bị che.
  [app-lock.md](docs/app-lock.md)
- Mật khẩu, passphrase và SQL trong tab truy vấn được mã hoá bằng kho khoá của
  hệ thống (libsecret trên Linux, DPAPI trên Windows), chỉ nằm trên máy đó và
  không bao giờ được đồng bộ đi.
- Phần giao diện không bao giờ chạm tới Node: `contextIsolation: true`,
  `nodeIntegration: false`, một API preload hẹp và một CSP nghiêm ngặt. Theo định
  nghĩa, kết quả in ra từ terminal là dữ liệu thù địch.

---

## Phím tắt

| Phím | Làm gì |
|---|---|
| `Ctrl+K`, `Ctrl+Shift+P` | Tìm nhóm, tab, bảng và collection |
| `Ctrl+Shift+T` | Tab mới, hoặc một truy vấn mới trong nhóm Database |
| `Ctrl+Shift+W` | Đóng tab |
| `Ctrl+Shift+R` | Đổi tên tab |
| `Ctrl+Shift+G` | Chuyển tab sang nhóm khác |
| `Alt+1…9` | Tới tab thứ n |
| `Ctrl+PageUp`, `Ctrl+PageDown` | Tab trước và tab sau |
| `Ctrl+Shift+1…9` | Đổi space |
| `Ctrl+Shift+A` | Spaces |
| `Ctrl+Shift+B` | Hiện và ẩn thanh nhóm |
| `Ctrl+Shift+D` | Hai nhóm cạnh nhau |
| `Ctrl+Shift+←`, `Ctrl+Shift+→` | Sang bên kia |
| `Ctrl+Shift+F` | Tìm trong tab |
| `Ctrl+Up`, `Ctrl+Down` | Lệnh trước và lệnh sau |
| `Ctrl+Shift+O` | Chép kết quả của lệnh cuối |
| `Ctrl+Shift+J` | Hiện và ẩn scratchpad |
| `Ctrl+Shift+E` | Dự án này chạy được những gì |
| `Ctrl+Shift+S` | Máy chủ và thiết bị |
| `Ctrl+Shift+L` | Khoá ngay |
| `Ctrl+Shift+C`, `Ctrl+Shift+V` | Chép và dán |
| `Ctrl+=`, `Ctrl+-`, `Ctrl+0` | Cỡ chữ |

---

## Cài đặt

**Ubuntu / Debian.** Tải tệp `.deb` ở
[bản phát hành mới nhất](https://github.com/OwlMobile-Studio/OwlShell/releases/latest):

```bash
sha256sum -c SHA256SUMS                          # kiểm tra trước, nếu bạn muốn
sudo apt install ./owlshell_0.3.0+*_amd64.deb    # dùng apt để kéo theo các gói cần
```

Gói này mang theo một profile AppArmor cấp `userns`, thứ mà sandbox của Chromium
cần trên Ubuntu, và nạp nó ngay khi cài. Cấu hình nằm ở `~/.config/owlshell`.
Nếu muốn tự dựng gói:

```bash
npm run release:deb                 # tạo dist/owlshell_<version>_amd64.deb
```

**Windows.** Bản phát hành chưa có tệp zip, và không thể dựng nó trên Linux: bản
build cần `tar.exe` của chính máy Windows và phần `node-pty` được dựng cho nó.
Từ một bản mã nguồn trên Windows:

```
npm run release:windows             # tạo một tệp zip trong dist\
```

Giải nén ở đâu cũng được rồi chạy `OwlShell.exe`. Không có trình cài đặt. Cấu
hình nằm ở `%APPDATA%\owlshell`.

macOS không nằm trong phạm vi và không có gì được dựng cho nó.

---

## Chạy từ mã nguồn

```bash
npm install
npm start           # dựng phần giao diện, rồi khởi động
npm run dev         # Vite với hot reload, Electron trỏ vào đó
npm run mockup      # bản mẫu giao diện tại http://localhost:12312
```

Bản chạy từ mã nguồn giữ cấu hình ở `~/.config/owlshell-dev`, nên nó và bản đã
cài có thể mở cùng lúc.

Trên Ubuntu, Electron sẽ không khởi động cho tới khi tiến trình trợ giúp sandbox
dùng được user namespace:

```bash
sudo ./scripts/setup-apparmor.sh    # không mất sau mỗi npm install
```

### Trước khi commit

```bash
npm run typecheck   # tiến trình chính, phần giao diện cùng template, và test
npm test            # node --test
```

Cả hai phải sạch. Ngoài ra, các test chạy với máy chủ thật trong container
Docker dùng một lần:

```bash
npm run test:db     # PostgreSQL, MariaDB, MySQL và MongoDB
npm run test:ssh    # một máy chủ SSH thật, xem .env.ssh.example
```

---

## Relay

Trên VPS của bạn, chạy từ máy của bạn:

```bash
scp -r server/ your-vps:/tmp/owlshell-server
ssh your-vps "sudo bash /tmp/owlshell-server/install.sh"
```

Lệnh này tạo `/opt/owlshell-relay`, sinh một chứng chỉ tự ký nếu chưa có, cài
unit của systemd và in ra pin của relay. Chạy lại để cập nhật; nó không bao giờ
ghi đè chứng chỉ, khoá hay allowlist của bạn. Sau đó mở cổng và ghi mỗi dòng một
pin thiết bị vào `/opt/owlshell-relay/allowlist.txt`. Xem
[server/README.md](server/README.md).

Không cơ sở dữ liệu, không thư viện phụ thuộc, không trạng thái nào ngoài một
map `pin -> socket`.

---

## Bố cục mã nguồn

| Thư mục | Có gì bên trong |
|---|---|
| `app/` | Phần terminal: tiến trình chính, IPC, worker cơ sở dữ liệu, và `renderer/` |
| `app/renderer/src/features/<tên>/` | Component của một tính năng, mã thuần của nó và phần store của nó |
| `app/types/` | Những gì phần giao diện và tiến trình chính dùng chung. Chỉ có kiểu |
| `server/` | Relay cho VPS của bạn |
| `docs/` | Vì sao mọi thứ lại như hiện tại |
| `mockup/` | Nơi một màn hình được vẽ trước khi được dựng |
| `test/` | `node --test`, cùng các test chạy với máy chủ thật |
| `packaging/`, `scripts/` | Bản phát hành, trình khởi động khi phát triển, phần kiểm kiểu |

Tất cả là TypeScript trừ bốn tệp, mỗi tệp có lý do riêng được nêu trong
[architecture.md](docs/architecture.md#typescript-and-where-it-is-checked).

---

## Hiện đang tới đâu

Đã dựng: ứng dụng, relay, phiên từ xa, sandbox Docker, git, Run, tab agent kèm
thông báo, tiếp tục cuộc trò chuyện và worktree, máy chủ SSH kèm SFTP, khung tệp
và explorer, mã PIN chính, tìm trong tab, scratchpad, workspace và spaces, cùng
nhóm Database cho PostgreSQL, MariaDB, MySQL và MongoDB.

Chưa dựng: đồng bộ cấu hình giữa các thiết bị, nhóm Redis và Valkey (đang tạm
dừng), và phần còn lại của mục 6 trong [ssh.md](docs/ssh.md). Windows được hỗ
trợ nhưng ít được dùng hơn Linux. [roadmap.md](docs/roadmap.md) có đầy đủ, theo
đúng thứ tự dựng.

Đây là một dự án cá nhân nhưng mở cho tất cả mọi người: không tài khoản, không
telemetry, không tự cập nhật, và không có macOS.

---

## Giấy phép

**MIT** — xem [LICENSE](LICENSE). Bạn được dùng, sửa, phát hành, thậm chí bán;
chỉ cần giữ lại phần ghi công.

Những thứ OwlShell dựng lên trên đó thì không phải tất cả đều là MIT, và một bản
phát hành có mang theo mã nguồn của người khác.
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) nói rõ của ai và theo giấy phép
nào. Trong đó có một thứ đòi hỏi ở bạn: trình kết nối `mariadb` dùng giấy phép
LGPL-2.1-or-later, nên bản build mà bạn phát hành phải mang theo giấy phép của
nó và phải để người dùng thay thế được nó — điều mà bản build hiện tại vốn đã
làm đúng, vì nó đi kèm dưới dạng tệp JavaScript thường.
