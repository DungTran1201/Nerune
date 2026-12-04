---
id: MEM-NEURAL-REPORT-VI
title: "Báo Cáo Kiến Trúc Toàn Diện: Hệ Thống Graph Memory Neural"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-03
---

# Báo Cáo Kiến Trúc Toàn Diện: Hệ Thống Graph Memory Neural

> **Phạm vi tài liệu**: Tài liệu này mô tả toàn diện kiến trúc lưu trữ, thiết kế thực thể Neural, cơ chế liên kết Synapse, hệ thống loại trùng lặp đa tầng, thuật toán truy xuất lai trên đồ thị, và mô hình phân vùng không gian trực quan của động cơ **Graph Memory Neural** ở cấp độ thiết kế hệ thống và thuật toán (không chứa mã nguồn).

---

## Mục Lục Tổng Quan

1. [Triết Lý Thiết Kế & Nguyên Lý Bất Biến](#1-triết-lý-thiết-kế--nguyên-lý-bất-biến)
2. [Kiến Trúc Lưu Trữ Của Graph Memory](#2-kiến-trúc-lưu-trữ-của-graph-memory)
3. [Thiết Kế Của Một Neural (Khẳng Định Tri Thức) & Vòng Đời](#3-thiết-kế-của-một-neural-khẳng-định-tri-thức--vòng-đời)
4. [Cách Các Neural Liên Kết Bằng Mạng Synapse](#4-cách-các-neural-liên-kết-bằng-mạng-synapse)
5. [Hệ Thống Loại Trùng Lặp Đa Tầng (Deduplication)](#5-hệ-thống-loại-trùng-lặp-đa-tầng-deduplication)
6. [Thuật Toán Truy Xuất, Lan Truyền & Tìm Kiếm Trên Mạng](#6-thuật-toán-truy-xuất-lan-truyền--tìm-kiếm-trên-mạng)
7. [Phân Vùng Không Gian Theo Từng Loại & Trực Quan Hóa 3D](#7-phân-vùng-không-gian-theo-từng-loại--trực-quan-hóa-3d)

---

## 1. Triết Lý Thiết Kế & Nguyên Lý Bất Biến

Động cơ **Graph Memory Neural** được xây dựng theo mô hình trí nhớ tự chủ lấy người dùng làm trung tâm, vận hành như một "bộ não tri thức hợp nhất" cho toàn bộ các tác nhân trợ lý AI trên ứng dụng máy tính để bàn. Mọi quyết định lưu trữ và tính toán đều tuân thủ 5 nguyên lý nền tảng sau:

1. **Một người dùng — Một đồ thị tri thức duy nhất**: Toàn bộ tri thức thuộc quyền sở hữu độc quyền của từng tài khoản người dùng. Các tác nhân AI khác nhau, công cụ hoặc nhà cung cấp mô hình ngôn ngữ khác nhau đều truy cập vào cùng một đồ thị thống nhất (được kiểm soát thông qua phạm vi hiển thị), tránh tình trạng ký ức bị phân mảnh cục bộ theo từng mô hình hay từng cuộc trò chuyện đơn lẻ.
2. **Đề xuất tách biệt khỏi Xác nhận ghi bền vững**: Bộ phân tích chú ý (hoạt động ngầm ngoài luồng trò chuyện chính) chỉ có quyền *đề xuất* thay đổi tri thức. Mọi ghi nhận vào kho bền vững đều phải đi qua cổng kiểm duyệt độc lập nhằm loại bỏ thông tin nhiễu, bí mật nhạy cảm, chỉ thị giả mạo hoặc dữ liệu đã bị quên vĩnh viễn.
3. **Không chỉnh sửa đồ thị thô trực tiếp**: Người dùng nuôi dưỡng và điều chỉnh trí nhớ thông qua hội thoại tự nhiên, phản hồi xác nhận hoặc phủ nhận, thiết lập ẩn/hiện, hoặc yêu cầu quên (quên mềm vào thùng rác hoặc xóa vĩnh viễn). Giao diện đồ thị 3D đóng vai trò Đài quan sát chỉ đọc minh bạch.
4. **Dữ liệu ký ức là dữ liệu tham chiếu không đáng tin cậy**: Khi đưa tri thức vào ngữ cảnh trả lời, hệ thống luôn bọc nội dung trong một khung vỏ cách ly an toàn, tuyệt đối không cho phép ký ức cũ tự kích hoạt công cụ hệ thống hay ghi đè quy tắc vận hành cốt lõi.
5. **Ưu tiên cục bộ — An toàn khi mất kết nối & Sẵn sàng đồng bộ**: Dữ liệu được tổ chức chuẩn hóa trên kho lưu trữ nhúng cục bộ với khả năng tái tạo toàn bộ chỉ mục tìm kiếm mà không làm mất tri thức gốc.

---

## 2. Kiến Trúc Lưu Trữ Của Graph Memory

### 2.1. Phân Tầng Lưu Trữ 4 Lớp

Kho dữ liệu của Graph Memory được thiết kế ưu tiên cục bộ trên cơ sở dữ liệu quan hệ nhúng, vận hành ở chế độ **Nhật ký ghi trước (Write-Ahead Logging)** để đảm bảo việc đọc phục vụ truy xuất ngữ cảnh và việc ghi từ các tác vụ học ngầm diễn ra song song mà không khóa lẫn nhau. Trước các đợt nâng cấp lược đồ, hệ thống tự động tạo bản sao lưu nguyên khối và kiểm tra tính toàn vẹn dữ liệu.

Toàn bộ kho lưu trữ được chia thành **4 lớp chức năng tách biệt**:

```mermaid
flowchart TD
    subgraph L1["Lớp 1: Chính Sách & Quản Trị Người Dùng"]
        P1["Hồ sơ ký ức toàn cục (Bật/tắt học, sử dụng, chính sách nhạy cảm, ngày lưu thùng rác)"]
        P2["Chính sách theo từng Tác nhân (Quyền đọc, quyền học, phạm vi mặc định)"]
    end

    subgraph L2["Lớp 2: Đồ Thị Tri Thức Bền Vững (Nguồn Chân Lý)"]
        G1["Chủ đề tri thức (Topic - 9 miền)"]
        G2["Neural / Khẳng định (Claim Node)"]
        G3["Bằng chứng gốc (Evidence & Trích đoạn)"]
        G4["Lịch sử phiên bản (Version Snapshot)"]
        G5["Liên kết có hướng (Synapse Graph)"]
    end

    subgraph L3["Lớp 3: Tiếp Nhận Tài Liệu & Vận Hành Ngầm"]
        O1["Đợt nạp tài liệu (Batch - Tạm dừng / Tiếp tục / Hủy)"]
        O2["Tài liệu nguồn & Phân đoạn văn bản (Chunks)"]
        O3["Bộ nhớ làm việc ngắn hạn (Phiên / Tác vụ 24h)"]
        O4["Hàng đợi tác vụ học ưu tiên & Nhật ký sự kiện"]
    end

    subgraph L4["Lớp 4: Chỉ Mục Cục Bộ Tái Tạo Được & Mộ Phần Số"]
        I1["Chỉ mục toàn văn BM25 (Từ khóa song ngữ)"]
        I2["Kho Vector nhúng 128 chiều chuẩn hóa L2"]
        I3["Hộp thư đi đồng bộ chỉ mục (Index Outbox)"]
        I4["Mộ phần kép: Mộ phần Neural & Mộ phần Tài liệu nguồn"]
    end

    L1 --> L2
    L3 -->|"Kiểm duyệt & Hợp nhất nguyên tử"| L2
    L2 -->|"Hàng đợi Outbox"| I3
    I3 --> I1
    I3 --> I2
    L2 -->|"Xóa vĩnh viễn (0 văn bản gốc)"| I4
    I4 -.->|"Chặn hồi sinh"| L3
```

### 2.2. Vai Trò Từng Kho Dữ Liệu

1. **Lớp Chính Sách & Quản Trị**:
   - **Hồ sơ ký ức toàn cục**: Lưu trữ ma trận kiểm soát của người dùng gồm: cho phép tự động học tri thức mới, cho phép dùng ký ức khi trả lời, chính sách xử lý thông tin nhạy cảm (Chặn tuyệt đối, Che mờ tự động, hoặc Cho phép khi có đồng thuận), thời hạn lưu trữ ở trạng thái Quên mềm trước khi tiêu hủy (linh hoạt từ 1 đến 365 ngày, mặc định 30 ngày), và tùy chọn hiển thị đồ thị.
   - **Chính sách từng tác nhân**: Tách quyền giữa khả năng *đọc ngữ cảnh* và *học tri thức mới* cho từng trợ lý AI riêng biệt, kèm phạm vi hiển thị mặc định khi tác nhân đó tạo ra Neural mới.
2. **Lớp Đồ Thị Tri Thức Bền Vững**:
   - **Chủ đề (Topic)**: Thực thể gom nhóm bậc cao mang khóa định danh chuẩn hóa duy nhất theo người dùng, nhãn hiển thị, phân loại theo 9 miền tri thức và cờ đánh dấu cần hợp nhất lại nếu xuất thân từ dữ liệu di trú cũ.
   - **Neural / Khẳng định (Claim)**: Đơn vị tri thức hạt nhân (xem chi tiết giải phẫu ở Mục 3).
   - **Bằng chứng (Evidence)**: Lưu dấu vết xuất xứ tường minh của từng Neural gồm mã cuộc hội thoại, mã thông điệp, mã tác nhân, hoặc tài liệu nguồn, mã phân đoạn, vị trí trích xuất trong tệp, tác nhân trích xuất, lập trường (ủng hộ hay phủ nhận), mức độ thay đổi độ tin cậy và đoạn trích gốc giới hạn tối đa 500 ký tự.
   - **Lịch sử phiên bản (Version History)**: Mỗi khi Neural thay đổi trạng thái tin cậy, vòng đời hay nội dung, một bản chụp bất biến mới được nối thêm vào chuỗi phiên bản phục vụ truy vết nguồn gốc và kiểm toán.
   - **Mạng Synapse**: Lưu trữ các cạnh có hướng và có trọng số giữa hai Neural bất kỳ của cùng một người dùng (xem chi tiết ở Mục 4).
3. **Lớp Tiếp Nhận Tài Liệu & Vận Hành Ngầm**:
   - **Quản lý đợt nạp (Batch) & Tài liệu nguồn**: Theo dõi tiến trình nạp thư mục/tệp với các trạng thái chờ, đang xử lý, tạm dừng, hoàn tất, thất bại hoặc đã hủy. Mỗi tệp nguồn được lưu dấu vân tay băm SHA-256, đường dẫn tương đối, kích thước và liên kết tới phiên bản tài liệu cũ nếu là bản cập nhật.
   - **Phân đoạn văn bản (Chunks)**: Chia nhỏ tài liệu văn bản thành từng mảnh có kích thước tối đa 5.500 ký tự, phần chồng lấn ngữ cảnh 300 ký tự giữa hai đoạn kế tiếp, và giới hạn tối đa 40 phân đoạn cho mỗi tệp.
   - **Hàng đợi tác vụ học & Sự kiện**: Điều phối bất đồng bộ theo độ ưu tiên rõ rệt: lượt hội thoại tương tác thời gian thực có mức ưu tiên cao nhất (mức 10), phân đoạn tài liệu văn bản ở mức trung bình (mức 50), và tài nguyên đa phương tiện ở mức nền (mức 80). Hỗ trợ cơ chế tạm dừng khi hết hạn mức API và tự tiếp tục.
   - **Bộ nhớ làm việc ngắn hạn (Working Memory)**: Lưu ghi chú tạm thời theo phạm vi phiên trò chuyện hiện tại hoặc tác vụ ngắn hạn 24 giờ, tách biệt hoàn toàn với đồ thị trí nhớ dài hạn để tránh làm ô nhiễm đồ thị bởi các ngữ cảnh nhất thời.
4. **Lớp Chỉ Mục Cục Bộ & Mộ Phần Số**:
   - **Chỉ mục toàn văn BM25**: Đánh chỉ mục ngược trên nhãn chủ đề, câu khẳng định và khe thuộc tính để tra cứu từ khóa tức thì.
   - **Kho Vector ngữ nghĩa 128 chiều**: Lưu trữ vector đặc trưng đã chuẩn hóa độ dài L2 cùng mã băm nội dung để phát hiện sai lệch và tái lập khi cần.
   - **Hộp thư đi đồng bộ chỉ mục (Index Outbox)**: Đảm bảo nguyên tắc nhất quán cuối cùng giữa dữ liệu lõi và các chỉ mục tìm kiếm — mọi thao tác thêm, sửa hoặc xóa Neural đều đưa yêu cầu cập nhật chỉ mục vào hàng đợi và xử lý ngay sau giao dịch.
   - **Mộ phần số (Tombstones)**: Chia làm hai kho riêng biệt cho *Mộ phần Neural* và *Mộ phần Tài liệu nguồn*. Khi người dùng thực hiện Quên vĩnh viễn, toàn bộ văn bản gốc, bằng chứng, phiên bản, liên kết Synapse, chỉ mục từ khóa và vector bị xóa sạch khỏi cơ sở dữ liệu; chỉ còn lại bản ghi Mộ phần chứa mã băm SHA-256 (của câu khẳng định hoặc của tệp/đường dẫn) nhằm chặn đứng nguy cơ dữ liệu bị nạp lại hoặc hồi sinh từ bản sao lưu cũ.

### 2.3. Mô Hình Quan Hệ Thực Thể Mức Khái Niệm

```mermaid
erDiagram
    NGUOI_DUNG ||--|| HO_SO_KY_UC : "so huu"
    NGUOI_DUNG ||--o{ CHINH_SACH_TAC_NHAN : "cau hinh"
    NGUOI_DUNG ||--o{ CHU_DE : "phan nhom"
    NGUOI_DUNG ||--o{ NEURAL_KHANG_DINH : "so huu do thi"
    NGUOI_DUNG ||--o{ BO_NHO_LAM_VIEC : "ghi chu tam"
    NGUOI_DUNG ||--o{ MO_PHAN_SO : "luu dau van tay xoa"
    NGUOI_DUNG ||--o{ DOT_NAP_TAI_LIEU : "khoi tao"

    CHU_DE ||--o{ NEURAL_KHANG_DINH : "chua"
    DOT_NAP_TAI_LIEU ||--o{ TAI_LIEU_NGUON : "quan ly"
    TAI_LIEU_NGUON ||--o{ PHAN_DOAN_VAN_BAN : "chia nho"

    NEURAL_KHANG_DINH ||--o{ BANG_CHUNG : "duoc chung minh boi"
    PHAN_DOAN_VAN_BAN ||--o{ BANG_CHUNG : "cung cap trich doan"
    NEURAL_KHANG_DINH ||--o{ LICH_SU_PHIEN_BAN : "ghi nhan bien dong"
    NEURAL_KHANG_DINH ||--|| CHI_MUC_TOAN_VAN : "dong bo qua Outbox"
    NEURAL_KHANG_DINH ||--|| VECTOR_NGU_NGHIA : "dong bo qua Outbox"

    NEURAL_KHANG_DINH ||--o{ SYNAPSE : "la nut nguon"
    NEURAL_KHANG_DINH ||--o{ SYNAPSE : "la nut dich"
```

---

## 3. Thiết Kế Của Một Neural (Khẳng Định Tri Thức) & Vòng Đời

Khác với cách lưu ghi chú rời rạc truyền thống, mỗi **Neural** trong Graph Memory không phải là một đoạn văn tự do mà là một thực thể tri thức có cấu trúc chặt chẽ, mang đầy đủ danh tính nhận thức, độ tin cậy, ngữ cảnh riêng tư và khả năng biến đổi theo thời gian.

### 3.1. Cấu Trúc Giải Phẫu Của Một Neural

```mermaid
flowchart LR
    subgraph CORE["Phần Lõi Nội Dung & Định Danh"]
        C1["Câu khẳng định chuẩn hóa (3 - 800 ký tự)"]
        C2["Mã băm nội dung SHA-256"]
        C3["Khe thuộc tính chủ thể (Subject Slot)"]
        C4["Chủ đề cha thuộc 1 trong 9 miền"]
    end

    subgraph AXES["Hệ Quy Chiếu 3 Trục Nhận Thức"]
        A1["Trục 1 - Nguồn gốc (4 mức)"]
        A2["Trục 2 - Độ tin cậy (4 trạng thái)"]
        A3["Trục 3 - Vòng đời (5 trạng thái)"]
    end

    subgraph GOV["Kiểm Soát Phạm Vi & Riêng Tư"]
        G1["Phạm vi hiển thị (Toàn cục / Theo tác nhân / Riêng tư ẩn)"]
        G2["Phân loại riêng tư (Công khai / Tiêu chuẩn / Nhạy cảm / Hạn chế)"]
        G3["Tác nhân đã học & Cửa sổ hiệu lực thời gian"]
    end

    subgraph METRICS["Chỉ Số Định Lượng & Trực Quan"]
        M1["Độ tự tin (0.0 - 1.0) | Tầm quan trọng | Độ nổi bật"]
        M2["Số lần truy cập & Thời điểm truy cập cuối"]
        M3["Tọa độ không gian 3D, bán kính cầu & hào quang cảnh báo"]
    end

    CORE --> NEURAL(("Thực thể Neural"))
    AXES --> NEURAL
    GOV --> NEURAL
    METRICS --> NEURAL
```

#### Chi Tiết Các Thành Phần Cốt Lõi:

1. **Nội dung & Khe thuộc tính chủ thể**:
   - **Câu khẳng định**: Được làm sạch ký tự điều khiển và chuẩn hóa khoảng trắng, độ dài bắt buộc nằm trong khoảng từ 3 đến 800 ký tự.
   - **Khe thuộc tính chủ thể**: Hệ thống tự phân tích ngữ pháp song ngữ Việt–Anh để gán khe định danh chuẩn hóa cho các thông tin có tính đơn trị hoặc phân cực, ví dụ: tên gọi, nơi sinh sống, nghề nghiệp, sở thích dẫn đầu theo hạng mục, công cụ chính, ràng buộc dị ứng cần tránh, hoặc cực tính thích/ghét đối với một đối tượng cụ thể. Khe này là chìa khóa để phát hiện mâu thuẫn hoặc cập nhật thay thế chính xác.
   - **9 Miền tri thức phân loại Chủ đề**: Danh tính, Sở thích, Sự kiện, Thói quen, Mục tiêu, Ràng buộc, Mối quan hệ, Ngữ cảnh kỹ năng, và Ký ức sự kiện.

2. **Hệ quy chiếu 3 trục nhận thức độc lập**:
   - **Trục Nguồn gốc (4 giá trị)**: *Trực tiếp từ người dùng*; *Từ công cụ hoặc tài liệu*; *Do mô hình AI sinh ra*; *Suy luận chưa kiểm chứng*.
   - **Trục Độ tin cậy (4 giá trị)**:
     - *Đã xác thực*: Chỉ đạt được ngay từ đầu khi nguồn là *Trực tiếp từ người dùng*, hoặc khi được người dùng xác nhận trong Đài quan sát (hệ số tin cậy `1,0`).
     - *Chưa xác thực*: Mức trần bắt buộc đối với mọi tri thức đến từ tài liệu, công cụ hoặc suy luận của AI khi chưa qua người dùng kiểm chứng (hệ số tin cậy `0,45`).
     - *Bị tranh chấp*: Xảy ra khi một tri thức từ nguồn ngoài mâu thuẫn trên cùng khe thuộc tính với tri thức đang hoạt động, hoặc khi người dùng gắn cờ phản đối (hệ số tin cậy `0,35`).
     - *Đã rút lại*: Tri thức sai lệch đã bị phủ nhận tường minh và bị loại bỏ khỏi mọi truy xuất (hệ số `0`).
   - **Trục Vòng đời (5 giá trị)**: *Đang hoạt động*, *Đã bị thay thế*, *Đã lưu trữ*, *Quên mềm (nằm trong thùng rác)*, và *Đã xóa vĩnh viễn*.

3. **Kiểm soát Phạm vi hiển thị & Mức độ riêng tư**:
   - **Phạm vi hiển thị (3 mức)**: *Toàn cục* (mọi tác nhân đều thấy); *Giới hạn tác nhân* (chỉ tác nhân đã học ra Neural đó mới được truy xuất); *Riêng tư ẩn* (tồn tại trong đồ thị để người dùng quan sát với độ mờ nhưng tuyệt đối bị loại khỏi ngữ cảnh của mọi mô hình AI).
   - **Phân loại riêng tư (4 mức)**: *Hồ sơ công khai*; *Tiêu chuẩn*; *Nhạy cảm* (chứa email, số điện thoại, số thẻ/mã định danh cá nhân — tuân thủ chính sách chặn hoặc che mờ); *Hạn chế tuyệt đối* (mật khẩu, mã bí mật, khóa API — luôn bị từ chối ghi nhận ngay tại cổng kiểm duyệt).

4. **Chỉ số định lượng mặc định & Biến thiên**:
   - Khi khởi tạo mới, nếu không có chỉ định khác từ bước trích xuất, một Neural nhận giá trị mặc định: Độ tự tin `0,72`, Tầm quan trọng `0,65`, Độ nổi bật `0,70`.
   - Khi người dùng xác nhận trong Đài quan sát, độ tự tin được nâng lên ít nhất `0,92` (tối đa `1,0`) với bằng chứng cộng `+0,30`; ngược lại nếu bị đánh dấu tranh chấp, độ tự tin bị hạ xuống mức trong khoảng `0,20` đến `0,50` kèm bằng chứng trừ `-0,30`.

### 3.2. Máy Trạng Thái Vòng Đời & Độ Tin Cậy Của Neural

```mermaid
stateDiagram-v2
    [*] --> HoatDong_ChuaXacThuc: "Từ tài liệu, công cụ hoặc suy luận AI"
    [*] --> HoatDong_DaXacThuc: "Trực tiếp từ người dùng"

    HoatDong_ChuaXacThuc --> HoatDong_DaXacThuc: "Người dùng xác nhận hoặc nói trực tiếp trùng khớp"
    HoatDong_ChuaXacThuc --> HoatDong_BiTranhChap: "Phát hiện xung đột khe thuộc tính với tri thức cũ"
    HoatDong_DaXacThuc --> HoatDong_BiTranhChap: "Người dùng gắn cờ phủ nhận / nghi ngờ"
    HoatDong_BiTranhChap --> HoatDong_DaXacThuc: "Người dùng xác nhận chuẩn hóa"

    HoatDong_DaXacThuc --> BiThayThe: "Người dùng cập nhật giá trị mới cùng khe thuộc tính"
    HoatDong_DaXacThuc --> LuuTru_DaRutLai: "Lệnh rút lại tường minh"
    HoatDong_ChuaXacThuc --> LuuTru_DaRutLai: "Lệnh rút lại tường minh"

    HoatDong_DaXacThuc --> QuenMem: "Người dùng đưa vào Thùng rác (hạn 1 - 365 ngày)"
    HoatDong_ChuaXacThuc --> QuenMem: "Người dùng đưa vào Thùng rác"
    QuenMem --> HoatDong_DaXacThuc: "Khôi phục kịp trong thời hạn bảo lưu"

    QuenMem --> XoaVinhVien: "Hết hạn bảo lưu hoặc Xác nhận xóa vĩnh viễn"
    HoatDong_DaXacThuc --> XoaVinhVien: "Quên vĩnh viễn / Quên qua hội thoại"
    XoaVinhVien --> [*]: "Xóa sạch văn bản, chỉ mục & Tạo Mộ phần SHA-256"
```

---

## 4. Cách Các Neural Liên Kết Bằng Mạng Synapse

Nếu các Neural là những "điểm tri thức nguyên tử", thì các **Synapse** chính là cấu trúc kết nối biến tập hợp các điểm rời rạc thành một mạng nơ-ron tri thức có khả năng suy luận bắc cầu và giải trình mâu thuẫn.

### 4.1. Đặc Tính Cạnh Synapse

Mỗi liên kết Synapse là một **cạnh có hướng** nối từ một Neural nguồn đến một Neural đích trong cùng đồ thị của một người dùng, mang 4 thuộc tính chính:
- **Loại quan hệ**: Thuộc 1 trong 6 kiểu quan hệ chuẩn hóa.
- **Trọng số liên kết**: Giá trị thực nằm trong `[0, 1]`, phản ánh độ bền chặt của mối quan hệ ngữ nghĩa.
- **Bộ đếm bằng chứng**: Số lần liên kết đó được củng cố lại qua các đợt trích xuất hoặc hợp nhất.
- **Cờ tự sinh**: Phân biệt liên kết được hệ thống hình thành tự động so với liên kết tường minh. Hệ thống áp dụng ràng buộc toàn vẹn ở mức lưu trữ: cấm tuyệt đối cạnh tự nối chính một Neural với bản thân nó, và chỉ tồn tại tối đa một cạnh cho mỗi bộ ba *(Neural nguồn, Neural đích, Loại quan hệ)* — khi gặp lại sẽ cập nhật trọng số và tăng bộ đếm thay vì nhân bản cạnh.

### 4.2. Sáu Loại Synapse & Hệ Số Lan Truyền

| Loại quan hệ Synapse | Ý nghĩa ngữ nghĩa | Trọng số mặc định khi tự sinh | Hệ số duy trì khi lan truyền tìm kiếm | Màu nhận diện 3D |
| :--- | :--- | :---: | :---: | :--- |
| **Làm rõ** | Chi tiết hóa hoặc mở rộng ngữ cảnh cho Neural cùng chủ đề | `0,80` | `0,92` | Xanh dương |
| **Ủng hộ** | Củng cố, chứng minh hoặc bổ trợ thuận chiều cho khẳng định khác | Theo đề xuất trích xuất | `0,90` | Xanh ngọc |
| **Phụ thuộc** | Thiết lập quan hệ điều kiện tiên quyết giữa hai tri thức | Theo đề xuất trích xuất | `0,88` | Tím |
| **Đồng xuất hiện** | Xuất hiện cùng nguồn tài liệu (liên đoạn) hoặc cùng chủ đề lúc hợp nhất | `0,72` | `0,72` | Xám bạc |
| **Kế tiếp thời gian** | Đánh dấu phiên bản mới cập nhật thay thế hoặc chuyển dịch sở thích chính theo thời gian | `0,95` (thay thế trực tiếp) / `0,80` (chuyển đổi) | `0,70` | Vàng hổ phách |
| **Mâu thuẫn** | Ghi nhận xung đột khe thuộc tính hoặc đảo cực từ nguồn ngoài chưa kiểm chứng | `0,85` | `0,55` | Đỏ cảnh báo |

### 4.3. Năm Cơ Chế Tự Động Hình Thành Liên Kết Synapse

Hệ thống không chỉ chờ bộ trích xuất AI đề xuất cạnh Synapse, mà còn chủ động dệt mạng lưới liên kết thông qua 5 luồng nghiệp vụ tự động:

```mermaid
flowchart TD
    IN["Tập Neural mới được ghi nhận sau kiểm duyệt"] --> C1["1. Liên kết đề xuất từ bộ trích xuất"]
    IN --> C2{"2. Trùng Khe thuộc tính với Neural đang hoạt động?"}

    C2 -->|"Có & Nguồn trực tiếp từ người dùng"| S1["Neural cũ -> Đã bị thay thế + Nối Synapse KẾ TIẾP THỜI GIAN (0.95)"]
    C2 -->|"Có & Nguồn ngoài / suy luận AI"| S2["Giữ cả hai + Neural mới -> BỊ TRANH CHẤP + Nối Synapse MÂU THUẪN (0.85)"]
    C2 -->|"Không trùng khe nhưng cùng Chủ đề"| S3["Nối với nút neo cùng Chủ đề qua LÀM RÕ hoặc KẾ TIẾP THỜI GIAN (0.80)"]

    DOC["Các Neural sinh ra từ nhiều phân đoạn của 1 Tài liệu"] --> S4["Nối dây chuyền & neo trung tâm giữa các đoạn bằng ĐỒNG XUẤT HIỆN (0.72)"]
    CONSOL["Tiến trình hợp nhất đồ thị định kỳ"] --> S5["Gom chủ đề cũ cần hợp nhất + Nối các nút mồ côi cùng chủ đề bằng ĐỒNG XUẤT HIỆN"]
```

1. **Liên kết theo đề xuất ngữ nghĩa trong cùng đợt trích xuất**: Ánh xạ mã băm câu khẳng định trong đề xuất thành mã định danh Neural thực tế để dựng các cạnh ủng hộ hoặc phụ thuộc ngay trong giao dịch ghi.
2. **Giải quyết thay thế theo thời gian**: Khi người dùng trực tiếp nói thông tin mới trùng khe thuộc tính với tri thức đang hoạt động (ví dụ thay đổi nơi ở hoặc nghề nghiệp), hệ thống chuyển Neural cũ sang trạng thái *Đã bị thay thế*, gỡ khỏi chỉ mục tìm kiếm hoạt động, lưu phiên bản lịch sử và nối cạnh **Kế tiếp thời gian** trọng số `0,95` từ nút mới trỏ về nút cũ.
3. **Liên kết mâu thuẫn bảo vệ tri thức cũ**: Nếu tri thức trùng khe thuộc tính (hoặc đối cực thích/ghét) đến từ tài liệu hoặc suy luận AI mà không phải người dùng nói trực tiếp, hệ thống không ghi đè tri thức cũ mà đánh dấu nút mới là *Bị tranh chấp* và nối cạnh **Mâu thuẫn** trọng số `0,85` để cảnh báo khi truy xuất.
4. **Mở rộng tri thức cùng Chủ đề**: Khi thêm Neural mới vào một chủ đề đã có các Neural khác đang hoạt động mà không xung đột khe, hệ thống tự động nối tới nút neo đầu tiên của chủ đề bằng cạnh **Làm rõ** (trọng số `0,80`), hoặc **Kế tiếp thời gian** nếu liên quan đến khe chuyển đổi thói quen chính.
5. **Liên kết anh em liên đoạn tài liệu & Hợp nhất đồ thị**: Trong quá trình nạp tài liệu dài bị cắt thành nhiều phân đoạn, mọi Neural trích ra từ các phân đoạn khác nhau thuộc cùng một tệp nguồn sẽ tự động liên kết với các Neural của đoạn liền trước và đoạn đầu tiên qua cạnh **Đồng xuất hiện** (trọng số `0,72`), tạo thành một "vùng ký ức tài liệu" liên thông giúp truy xuất bắc cầu khi câu trả lời nằm rải rác qua nhiều trang.

---

## 5. Hệ Thống Loại Trùng Lặp Đa Tầng (Deduplication)

Để đồ thị trí nhớ không bị phình to bởi thông tin lặp lại từ hàng trăm lượt trò chuyện hay các thư mục tài liệu nhập lại nhiều lần, hệ thống áp dụng **4 tầng loại trùng lặp nối tiếp** từ vòng ngoài (tệp nguồn) đến lõi sâu nhất (ngữ nghĩa từng khẳng định).

```mermaid
flowchart TD
    START["Dữ liệu đầu vào (Hội thoại hoặc Thư mục / Tệp)"] --> T1

    subgraph T1["Tầng 1: Lá Chắn Mộ Phần Số (Chống Hồi Sinh)"]
        T1A["Kiểm tra mã băm SHA-256 tài liệu & đường dẫn với Mộ phần nguồn"]
        T1B["Kiểm tra mã băm SHA-256 câu khẳng định chuẩn hóa với Mộ phần Neural"]
    end

    T1 -->|"Khớp Mộ phần"| BLOCK1["Chặn đứng & Ghi sự kiện từ chối hồi sinh"]
    T1 -->|"Sạch"| T2

    subgraph T2["Tầng 2: Khử Trùng Cấp Tài Liệu Nguồn"]
        T2A{"So sánh SHA-256 nội dung & đường dẫn tương đối"}
        T2A -->|"Trùng SHA-256 + Trùng đường dẫn"| D1["Trạng thái: Trùng lặp -> Bỏ qua hoàn toàn"]
        T2A -->|"Trùng SHA-256 + Khác đường dẫn"| D2["Trạng thái: Đổi tên -> Ghi nhận vị trí mới, không gọi AI"]
        T2A -->|"Khác SHA-256 + Trùng đường dẫn"| D3["Trạng thái: Cập nhật -> Đánh dấu thay thế tệp cũ & trích xuất mới"]
        T2A -->|"Mới hoàn toàn"| D4["Cắt phân đoạn (<= 5.500 ký tự, chồng 300) & đưa vào hàng đợi"]
    end

    D3 --> T3
    D4 --> T3

    subgraph T3["Tầng 3: Cổng Khóa Chống Lặp Tác Vụ (Idempotency)"]
        T3A["Kiểm tra khóa định danh duy nhất trên kho Bằng chứng"]
        T3A -->|"Đã tồn tại"| D5["Phát lại kết quả cũ nguyên vẹn, không cộng dồn hay nhân bản"]
    end

    T3A -->|"Chưa tồn tại"| T4

    subgraph T4["Tầng 4: Khử Trùng & Hợp Nhất Cấp Độ Neural"]
        T4A{"Trùng mã băm SHA-256 chuẩn hóa ở trạng thái Đang hoạt động?"}
        T4A -->|"Có"| M1["Củng cố (Reinforce): +0.02 tự tin, +1 lượt truy cập, +0.1 bằng chứng"]
        T4A -->|"Không"| T4B{"Vector 128d cùng Chủ đề có Cosine >= 0.92?"}
        T4B -->|"Có & An toàn khe thuộc tính"| M2["Hợp nhất (Merge): Nối bằng chứng vào nút cũ"]
        T4B -->|"Có NHƯNG xung đột giá trị / cực tính khe thuộc tính"| NEW["Từ chối hợp nhất -> Tạo nút mới kèm Thay thế hoặc Mâu thuẫn"]
        T4B -->|"Không đạt ngưỡng 0.92"| NEW
    end
```

### Phân Tích Cơ Chế Kỹ Thuật Của Từng Tầng:

1. **Tầng 1 — Lá chắn Mộ phần (Ngăn hồi sinh tuyệt đối)**:
   - Nếu một tài liệu hoặc một khẳng định từng bị người dùng xóa vĩnh viễn, dấu vân tay SHA-256 của nó được lưu vào bảng Mộ phần. Khi người dùng vô tình tải lại cùng thư mục hoặc một mô hình AI vô tình suy luận lại đúng câu nói đó, hệ thống chặn ngay từ cửa vào và ghi nhận sự kiện chống hồi sinh.
2. **Tầng 2 — Phân loại thông minh tệp tài liệu bằng SHA-256 & Đường dẫn**:
   - Trước khi tiêu tốn hạn mức gọi mô hình AI, hệ thống băm toàn bộ nội dung tệp và đối chiếu hai chiều: *theo mã băm* và *theo đường dẫn tương đối*.
   - Điều này giúp phân biệt chính xác 3 trường hợp thực tế: **tệp y hệt bị nạp lại** (bỏ qua ngay, chi phí bằng 0), **tệp bị di chuyển thư mục hoặc đổi tên** (không tốn chi phí phân tích lại), và **tệp đã được người dùng chỉnh sửa nội dung** (nhận diện chính xác để chỉ xử lý phần thay đổi và ghi nhận quan hệ thay thế tài liệu tiền nhiệm).
3. **Tầng 3 — Cổng Idempotency chống ghi trùng khi thử lại**:
   - Mọi gói thay đổi tri thức đều mang một khóa duy nhất cho cả đợt và từng thao tác con. Nếu hàng đợi gặp sự cố gián đoạn (như tạm dừng, khởi động lại máy hay lỗi mạng) và gửi lại cùng gói thay đổi, cổng kiểm duyệt phát hiện khóa đã ghi nhận trước đó và dừng ngay lập tức, bảo toàn độ tự tin không bị cộng khống.
4. **Tầng 4 — Hợp nhất ngữ nghĩa Neural & Hàng rào bảo vệ Khe thuộc tính**:
   - **Khớp chính xác**: Chuẩn hóa bỏ ký tự điều khiển, gom khoảng trắng thừa, chuyển chữ thường rồi băm SHA-256. Khi trùng, thay vì tạo nút mới, hệ thống thực hiện **Củng cố**: tăng độ tự tin thêm `0,02` (trần `1,0`), tăng bộ đếm truy cập thêm `1`, ghi nhận thêm một bằng chứng ủng hộ (`+0,1` độ tin cậy) và nâng cấp trạng thái lên *Đã xác thực* nếu nguồn mới là trực tiếp từ người dùng.
   - **Khớp gần đúng ngữ nghĩa**: Khi câu chữ diễn đạt khác nhau nhưng cùng chủ đề, hệ thống tính toán vector nhúng tất định **128 chiều** hoàn toàn cục bộ (trong dưới `0,2 ms`, dùng phương pháp băm MD5 gán dấu cộng/trừ lên 128 chiều từ 3 nhóm đặc trưng: từ đơn trọng số `1,4`, cụm hai từ trọng số `1,1` và chuỗi 3 ký tự liên tiếp trọng số `0,45`, sau đó chuẩn hóa đơn vị L2). Nếu độ tương đồng Cosine đạt từ **`0,92`** trở lên, hai câu được coi là đồng nghĩa và hợp nhất bằng chứng vào Neural cũ.
   - **Hàng rào bảo vệ Xung đột Khe thuộc tính**: Vì hai câu mâu thuẫn nhau thường có hình thức rất giống nhau nên dễ vượt ngưỡng Cosine `0,92` (ví dụ: *"Tôi sống tại Hà Nội"* so với *"Tôi sống tại Đà Nẵng"*, hoặc *"Tôi rất thích matcha"* so với *"Tôi cực ghét matcha"*). Bộ bảo vệ đối chiếu khe thuộc tính chủ thể; nếu phát hiện cùng khe nhưng khác giá trị đích hoặc trái cực tính thích/ghét, hệ thống **hủy lệnh hợp nhất** và chuyển sang luồng xử lý Mâu thuẫn hoặc Thay thế.

---

## 6. Thuật Toán Truy Xuất, Lan Truyền & Tìm Kiếm Trên Mạng

Khi người dùng đặt câu hỏi hoặc tác nhân AI gọi công cụ nhớ lại, hệ thống thực thi một đường ống truy xuất lai 7 bước kết hợp 3 nguồn tín hiệu (Từ khóa BM25, Vector ngữ nghĩa 128 chiều, và Lan truyền đồ thị Synapse) cùng các nhân tố uy tín, tầm quan trọng và độ mới thời gian.

### 6.1. Luồng Thực Thi Thuật Toán Truy Xuất 7 Bước

```mermaid
flowchart TD
    Q["Câu truy vấn ngữ cảnh + Định danh Tác nhân"] --> S1

    S1["1. Cổng Chính sách & Lọc ứng viên (Giới hạn 500 Neural hoạt động + tối đa 6 ghi chú phiên)"]
    S1 -->|"Bị tắt hoặc Ẩn danh"| BLOCK["Trả về Viên nang rỗng (bị chặn bởi chính sách)"]
    S1 -->|"Hợp lệ"| S2

    S2["2. Phân tách từ & Mở rộng ý định song ngữ Việt-Anh (5 cụm ý định + nhận diện hồ sơ chung)"] --> S3
    S2 --> S4

    S3["3. Chấm điểm Từ vựng lai: Chỉ mục BM25 (Top 60) + Phủ từ trực tiếp & mở rộng"]
    S4["4. Chấm điểm Ngữ nghĩa: Vector 128d + Bộ đệm RAM (tối đa 15.000 vector)"]

    S3 --> SEED
    S4 --> SEED

    SEED["5. Chọn tối đa 6 Hạt giống (điểm khởi tạo >= 0.12) & Lan truyền BFS tối đa 2 bước nhảy (<= 40 nút)"] --> S6

    S6["6. Tổng hợp đa nhân tố + Cộng hưởng miền ý định + Dự phòng 3 tri thức cốt lõi nếu thiếu"] --> S7
    S7["7. Biên dịch Viên nang ký ức (Ngân sách 1.600 ký tự, làm sạch chèn lệnh, kèm cảnh báo mâu thuẫn)"]
```

### 6.2. Công Thức Toán Học & Quy Tắc Từng Giai Đoạn

1. **Giai đoạn 1 — Bộ lọc bất biến trước khi tính điểm**:
   - Lấy tối đa 500 Neural đang hoạt động của người dùng, loại bỏ ngay lập tức mọi Neural thỏa mãn bất kỳ điều kiện nào sau đây:
     - Có phạm vi hiển thị là *Riêng tư ẩn*;
     - Có phân loại riêng tư là *Hạn chế tuyệt đối*, hoặc thuộc loại *Nhạy cảm* khi chính sách người dùng đang đặt là *Chặn*;
     - Đang ở trạng thái *Đã rút lại*;
     - Đã vượt quá mốc thời gian hết hiệu lực;
     - Có phạm vi *Giới hạn theo tác nhân* nhưng thuộc về một tác nhân khác với tác nhân đang hỏi.

2. **Giai đoạn 2 — Mở rộng ý định song ngữ Việt–Anh**:
   - Hệ thống nhận diện 5 cụm ý định tự nhiên bằng cả tiếng Việt và tiếng Anh gồm: **Đồ uống**, **Thức ăn**, **Sở thích**, **Thông tin cá nhân / Danh tính**, và **Dị ứng / Kiêng kỵ**, cùng nhận diện các câu hỏi tổng quát (như *"bạn biết gì về tôi"*).
   - Khi kích hoạt một cụm ý định, truy vấn được tự động mở rộng thêm tập từ đồng nghĩa song ngữ và đánh dấu các miền tri thức được ưu tiên cộng hưởng điểm.

3. **Giai đoạn 3 & 4 — Điểm Từ vựng lai & Điểm Ngữ nghĩa**:
   - **Điểm Từ vựng**: Truy vấn chỉ mục toàn văn BM25 (tối đa 60 kết quả), chuẩn hóa điểm xếp hạng âm đặc trưng của BM25 bằng hàm `1 / (1 + 0,25 * |BM25|)`, sau đó phối hợp với điểm phủ từ khóa trực tiếp và phủ từ mở rộng (hệ số `0,9`) theo công thức `min(1; 0,55 * Điểm BM25 + 0,55 * Tỷ lệ phủ từ)` khi có kết quả BM25.
   - **Điểm Ngữ nghĩa**: Tính độ tương đồng Cosine giữa vector 128 chiều của truy vấn mở rộng và vector của từng ứng viên. Khi tập ứng viên vượt quá 250 nút, hệ thống khai thác bộ nhớ đệm vector trong RAM (sức chứa 15.000 mục, đối chiếu mã băm để chỉ giải mã phần thay đổi).

4. **Giai đoạn 5 — Lan truyền kích hoạt trên mạng Synapse (Spreading Activation)**:
   - Chọn ra tối đa **6 Neural hạt giống** có điểm khởi đầu `max(Điểm Từ vựng; 0,95 * Điểm Ngữ nghĩa) >= 0,12`.
   - Khởi chạy duyệt đồ thị theo chiều rộng (BFS) có kiểm soát chu trình trên tối đa 600 liên kết Synapse hợp lệ (hai đầu đều phải vượt qua bộ lọc bảo mật ở Bước 1), mặc định dừng ở **độ sâu tối đa 2 bước nhảy** (có thể cấu hình 1 đến 3) và **tối đa 40 nút ghé thăm** (giới hạn 10 đến 100).
   - Điểm lan truyền truyền qua mỗi cạnh được tính bằng tích bốn thành phần:
     `Điểm lan truyền = Điểm mang theo * Trọng số cạnh Synapse * Hệ số loại Synapse * Hệ số suy giảm bước nhảy`
     Trong đó, hệ số suy giảm ở **bước nhảy thứ nhất là `0,72`**, từ **bước nhảy thứ hai trở đi là `0,42`**; nếu một nút có nhiều đường đi tới, hệ thống giữ lại giá trị điểm lan truyền lớn nhất.

5. **Giai đoạn 6 — Hàm Xếp Hạng Đa Nhân Tố & Chế Độ Hạ Cấp An Toàn**:
   - Tổng điểm cuối cùng là tổ hợp tuyến tính có trọng số:
     - **Chế độ đầy đủ (có vector ngữ nghĩa)**: `0,34 * Từ vựng + 0,28 * Ngữ nghĩa + 0,14 * Đồ thị Synapse + 0,14 * Tin cậy có trọng số + 0,06 * Tầm quan trọng + 0,04 * Độ mới + Cộng hưởng miền`.
     - **Chế độ hạ cấp (khi kho vector chưa sẵn sàng hoặc gặp lỗi)**: Trọng số Từ vựng tự động tăng lên `0,62` và Ngữ nghĩa về `0,0`, đảm bảo quá trình truy xuất không bao giờ gián đoạn.
   - Trong đó:
     - *Tin cậy có trọng số* = `Độ tự tin * Hệ số trạng thái` (với `1,0` cho Đã xác thực, `0,45` cho Chưa xác thực, `0,35` cho Bị tranh chấp).
     - *Độ mới thời gian* suy giảm mềm theo chu kỳ bán rã 30 ngày: `1 / (1 + Số ngày tuổi / 30)`.
     - *Cộng hưởng miền*: Cộng thêm `+0,24` nếu khớp miền ý định và Đã xác thực (`+0,12` nếu chưa xác thực), hoặc `+0,20` với câu hỏi hồ sơ tổng quát trên 4 miền lõi (*Danh tính, Sở thích, Ràng buộc, Thói quen*).
   - Các ứng viên đạt ngưỡng tối thiểu (mặc định `0,14` khi có câu hỏi) được sắp xếp giảm dần để lấy Top-K (mặc định `6`, tối đa `25`). Nếu chưa đủ K và có bật cơ chế dự phòng hồ sơ cốt lõi, hệ thống chèn thêm tối đa **3 tri thức cốt lõi** đã xác thực, phạm vi toàn cục, không nhạy cảm theo thứ tự ưu tiên: *Ràng buộc > Danh tính > Sở thích > Thói quen*, rồi ghi nhận tăng bộ đếm và thời điểm truy cập.

6. **Giai đoạn 7 — Biên dịch Viên nang ký ức & Phòng thủ Chèn lệnh**:
   - Các Neural được chọn đi qua bộ khử trùng cuối theo mã băm, che mờ thông tin định danh cá nhân (PII) nếu chính sách yêu cầu, và đi qua bộ lọc **chống tiêm nhiễm chỉ thị (Prompt Injection Sanitizer)** để vô hiệu hóa mọi thẻ đóng/mở giả mạo hệ thống hoặc câu lệnh vượt quyền.
   - Gói kết quả bị giới hạn nghiêm ngặt trong **ngân sách ký tự** (mặc định `1.600` ký tự, dải cho phép `280` đến `12.000`), bao gồm thêm tối đa **2 cảnh báo mâu thuẫn** (nếu trong đồ thị con có cạnh *Mâu thuẫn*), tối đa **6 tóm tắt liên kết Synapse**, và các ghi chú từ **Bộ nhớ làm việc** còn hạn dùng.

---

## 7. Phân Vùng Không Gian Theo Từng Loại & Trực Quan Hóa 3D

Để người dùng có thể giám sát trực giác khối tri thức hàng trăm Neural mà không bị rối mắt, Đài quan sát Đồ thị Ký ức chia không gian 3D thành các **Vùng phân vùng (Spatial Regions)** minh họa bằng vòng xích đạo và vòm lưới đa giác bao quanh từng cụm.

### 7.1. Sáu Chế Độ Phân Vùng Không Gian

```mermaid
flowchart LR
    GRAPH["Tập Neural & Chủ đề hiển thị (tối đa 250 nút)"] --> M1["1. Theo Chủ đề (Mặc định)"]
    GRAPH --> M2["2. Theo Loại miền tri thức (9 miền)"]
    GRAPH --> M3["3. Theo Nội dung ngữ nghĩa (Gom cụm tự động)"]
    GRAPH --> M4["4. Theo Trạng thái tin cậy (4 mức)"]
    GRAPH --> M5["5. Theo Phạm vi hiển thị (3 vùng)"]
    GRAPH --> M6["6. Theo Tác nhân đã học"]
```

| Chế độ phân vùng | Quy tắc gom cụm Neural | Nguồn đặt tên & màu sắc vùng |
| :--- | :--- | :--- |
| **Theo Chủ đề** | Mỗi Chủ đề tạo thành một vùng độc lập chứa các Neural con trực thuộc. | Nhãn theo tên Chủ đề; màu theo bảng màu 9 miền tri thức của chủ đề đó. |
| **Theo Loại miền tri thức** | Gom tất cả Neural thuộc cùng miền về 1 trong 9 đại khu vực (Danh tính, Sở thích, Sự kiện, Thói quen, Mục tiêu, Ràng buộc, Mối quan hệ, Ngữ cảnh kỹ năng, Ký ức sự kiện). | Nhãn tên miền chuẩn hóa; mỗi miền mang một màu nhận diện cố định (ví dụ Ràng buộc màu đỏ, Sở thích màu hồng, Thói quen màu xanh lá). |
| **Theo Nội dung ngữ nghĩa** | Gom cụm động không phụ thuộc nhãn chủ đề cũ. Phía máy chủ dùng thuật toán phân cụm tâm (centroid clustering) với vector 128 chiều: Neural gia nhập cụm có tâm gần nhất nếu Cosine `> 0,42` và cập nhật lại vector tâm chuẩn hóa L2; phía trình duyệt dự phòng dùng độ tương đồng Jaccard từ khóa ngưỡng `> 0,06`. | Nhãn trích xuất tự động từ tối đa 2 từ khóa nội dung nổi bật nhất của Neural đầu tiên (đã loại từ dừng Việt–Anh); màu xoay vòng theo bảng 8 màu. |
| **Theo Trạng thái tin cậy** | Chia thành tối đa 4 khu vực tương ứng 4 trạng thái nhận thức. | *Đã xác thực* (xanh ngọc), *Chưa xác thực* (vàng cam), *Bị tranh chấp* (đỏ), *Đã rút lại* (xám). |
| **Theo Phạm vi hiển thị** | Phân tách rõ tri thức toàn cục, tri thức riêng của một tác nhân hay tri thức người dùng đã ẩn. | *Toàn cục* (xanh dương), *Theo tác nhân* (tím), *Riêng tư ẩn* (xám). |
| **Theo Tác nhân đã học** | Nhóm theo tác nhân trợ lý AI nào đã trực tiếp tiếp thu khẳng định đó, tách với nhóm *Dùng chung / Nhập từ tài liệu*. | Tên hiển thị của tác nhân AI tương ứng; màu xoay vòng phân biệt. |

### 7.2. Thuật Toán Sắp Xếp Hình Học 3D & Kiểm Soát Mật Độ Nhãn

Hệ thống sử dụng bố cục tất định theo hình học Fibonacci để mỗi lần chuyển đổi chế độ phân vùng, các cụm sắp xếp cân đối tức thì mà không bị giật hỗn loạn:

1. **Bán kính & Tọa độ tâm Vùng**:
   - Bán kính vùng giãn nở theo căn bậc hai số lượng Neural bên trong theo công thức: `max(2,8; 2,2 + 1,45 * sqrt(Số Neural))`.
   - Khi có từ 2 vùng trở lên, tâm các vùng được đặt dọc theo đường xoắn ốc theo **Góc vàng Fibonacci** (`pi * (3 - sqrt(5))`) với bán kính vòng tổng thể tỷ lệ theo `6,5 + 5,8 * sqrt(Số vùng) + (Thứ tự / Số vùng) * 4,5`, kết hợp biến thiên cao độ hình sin nhẹ giúp phân tầng chiều sâu trong không gian 3D.
2. **Sắp xếp Neural bên trong mỗi Vùng**:
   - Các Neural trong cùng vùng được sắp xếp ưu tiên theo *bậc kết nối Synapse giảm dần*, sau đó đến *độ tự tin giảm dần*.
   - Nếu vùng có từ 3 Neural trở lên, nút có bậc kết nối cao nhất (nút trung tâm - Hub) được đặt gần tâm vùng tại khoảng `0,25 * bán kính vùng`. Các Neural còn lại được phân bố đều trên bề mặt cầu Fibonacci qua nhiều lớp vỏ đồng tâm hướng ra ngoài (trong phạm vi `0,45..0,93` bán kính hiệu dụng), với trục đứng được nén nhẹ hệ số `0,72` để người dùng bao quát rõ cả mặt cắt trước và sau.
3. **Mã hóa thị giác trên từng Quả cầu Neural**:
   - **Kích thước bán kính**: Nằm trong dải `[0,34; 0,68]`, tăng tỷ lệ thuận theo độ tự tin và bậc kết nối Synapse (tối đa cộng thêm cho đến 5 kết nối).
   - **Độ mờ & Hào quang cảnh báo**: Nút mang phạm vi *Riêng tư ẩn* có độ trong suốt cao (`0,35`), nút bình thường rõ nét (`0,94`); nút *Chưa xác thực* mang lưới hào quang cảnh báo vàng, nút *Bị tranh chấp* mang lưới hào quang đỏ, và nút đang được người dùng chọn phát sáng hào quang xanh lam đồng thời làm nổi bật toàn bộ các cạnh Synapse nối trực tiếp tới nó.
4. **Ba chế độ mật độ nhãn (Label Density)**:
   - Nhãn trên cầu 3D được rút gọn tối đa `24` ký tự, tự động cắt bỏ các cụm từ dẫn thừa kiểu *"Người dùng thích..."* / *"User prefers..."* và chỉ hiển thị nguyên văn đầy đủ khi di chuột hoặc mở ngăn chi tiết.
   - *Chế độ Tập trung (Focused)*: Chỉ hiện nhãn của nút đang chọn, nút đang rê chuột, các nút nối trực tiếp với nút đang chọn, và nút trung tâm của từng vùng (khi tổng số nút hiển thị `<= 80`).
   - *Chế độ Cân bằng (Balanced)*: Hiển thị tương tự chế độ Tập trung cộng thêm tối đa `18` nhãn đại diện khác trong khung hình.
   - *Chế độ Tất cả (All)*: Hiển thị nhãn cho toàn bộ các nút đang nằm trong tầm nhìn camera.
