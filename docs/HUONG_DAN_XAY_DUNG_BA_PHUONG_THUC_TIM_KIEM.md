# Ba phương thức tìm kiếm AI: cách xây dựng và vận hành

## 1. Mục đích và kiến trúc chung

Hệ thống tìm sản phẩm áo và giày bằng ba loại đầu vào: câu chữ, ảnh, hoặc ảnh kèm câu chữ. Cả ba đều dùng mô hình đa phương thức `google/siglip2-base-patch16-256` (SigLIP 2). Mô hình đưa văn bản và hình ảnh vào cùng một không gian vector 768 chiều, vì vậy có thể đo mức “gần nhau về ngữ nghĩa/thị giác” giữa truy vấn và sản phẩm.

Luồng chung:

```text
Catalog sản phẩm
  ├─ canonical_text ──> SigLIP 2 text encoder  ──> text embedding 768D
  └─ ảnh chính       ──> SigLIP 2 image encoder ──> image embedding 768D
                                                  ↓
                                  PostgreSQL + pgvector (product_embeddings)

Trình duyệt ──> FastAPI API ──> chuẩn hóa/lọc ──> vector truy hồi ──> danh sách xếp hạng
```

Mỗi vector được chuẩn hóa L2 (độ dài bằng 1). Cơ sở dữ liệu dùng cosine distance (`<=>`) của pgvector; độ tương đồng trả về được tính là `similarity = 1 - cosine_distance`. Điểm càng cao thì càng gần truy vấn hơn. Có hai loại vector trong bảng `product_embeddings`:

| Loại | Nguồn | Dùng cho |
|---|---|---|
| `text` | `canonical_text` của sản phẩm | Tìm kiếm bằng chữ |
| `image` | Ảnh sản phẩm | Tìm bằng ảnh và ảnh + chữ |

`canonical_text` được ghép từ tên, giới tính, màu, danh mục và mô tả nếu quản trị viên không nhập sẵn. Khi tạo sản phẩm qua API, hệ thống cố gắng sinh cả hai vector ngay sau khi lưu sản phẩm.

## 2. Tìm kiếm bằng văn bản (Text / Hybrid semantic search)

### Đầu vào và API

- API: `GET /api/v1/search/text`
- Tham số bắt buộc: `q` (1–255 ký tự)
- Tham số tùy chọn: `top_k`, `category_id`, `gender`, `color`, `min_price`, `max_price`, `min_similarity`, `sort`. Nếu không truyền `min_similarity`, backend dùng ngưỡng chung do Admin cấu hình.
- Giao diện chính gọi API này khi người dùng nhập ô tìm kiếm sản phẩm.

### Các bước xử lý

1. **Chuẩn hóa truy vấn.** `ai/search/query_normalization.py` dò các cách nói tiếng Việt/Anh rồi quy về dữ liệu catalog. Ví dụ `giày chạy bộ` → `Sports Shoes`, `áo có mũ` → `Sweatshirt`, `đen` → `Black`. Bộ luật cũng nhận biết hãng (Nike, Adidas…), giày cổ cao/thấp, giày lười, áo trơn, nhóm màu tối/sáng và từ khóa còn lại.
2. **Chặn truy vấn ngoài phạm vi.** Nếu không nhận ra sản phẩm áo, giày hoặc hãng thuộc catalog, hàm có thể đánh dấu ngoài phạm vi và không truy hồi dữ liệu.
3. **Tạo vector chữ.** Câu đã chuẩn hóa đi qua `Siglip2Encoder.encode_texts`, thu được vector 768 chiều đã L2-normalize.
4. **Lọc cứng trong SQL trước khi xếp hạng.** Những ràng buộc có thể xác định chính xác được áp bằng điều kiện SQL: danh mục (gồm con), màu, hãng, cổ cao/thấp, giới tính, khoảng giá và ngưỡng điểm. Như vậy câu “giày Nike đen” không chỉ dựa vào điểm AI mà phải thuộc Nike và màu đen theo dữ liệu.
5. **Xếp hạng vector.** pgvector so vector truy vấn với `embedding_type = 'text'`, cùng tên model; khoảng cách tăng dần tương đương điểm tương đồng giảm dần. Nếu người dùng chọn giá, thứ tự giá được đưa lên trước điểm vector. Áo trơn/giày lười và từ khóa tên sản phẩm còn nhận thêm ưu tiên xác định.
6. **Trả kết quả.** API trả câu gốc, các thuộc tính suy luận được và mỗi kết quả gồm sản phẩm, danh mục, giá, ảnh chính, điểm `[0, 1]`.

### Ví dụ

`giày chạy bộ Nike màu đen nam` được tách thành danh mục `Sports Shoes`, hãng `nike`, màu `Black`; sau đó chỉ các bản ghi thỏa điều kiện mới được xếp hạng bằng tương đồng ngữ nghĩa với câu truy vấn.

Vì kết hợp **semantic ranking** (vector) với **business filters/rules** (SQL), đây là “hybrid search”, không phải chỉ là tìm chuỗi ký tự.

## 3. Tìm kiếm bằng ảnh (Visual search)

### Đầu vào và API

- API: `POST /api/v1/search/image`
- Multipart field: `image`; chấp nhận JPEG, PNG, WebP, tối đa 10 MB.
- Tham số tùy chọn: `top_k` (mặc định 10 ở API), danh mục, giới tính, giá và `min_similarity`. Nếu không truyền, backend dùng ngưỡng chung do Admin cấu hình (mặc định 0,70).
- Trên giao diện, người dùng chọn ảnh từ máy hoặc nhận ảnh từ điện thoại qua Camera Relay/QR; modal tìm ảnh hiện tại gọi API với `top_k=40`, ngưỡng 0,55.

### Các bước xử lý

1. **Kiểm tra an toàn đầu vào.** Backend kiểm MIME type, dung lượng, dữ liệu rỗng và dùng Pillow để xác thực nội dung thực sự là JPEG/PNG/WebP. Ảnh truy vấn chỉ xử lý trong RAM, không được lưu vào database hay thư mục upload.
2. **Mã hóa ảnh.** Ảnh được đổi sang RGB, đưa vào `Siglip2Encoder.encode_images` và tạo vector thị giác 768 chiều.
3. **Áp điều kiện lọc.** Nếu người dùng đang lọc danh mục, giới tính hoặc giá, các điều kiện ấy được thêm vào SQL trước khi lấy kết quả.
4. **Truy hồi trong pgvector.** Chỉ các vector `embedding_type = 'image'`, có `product_image_id` và đúng model mới được so sánh cosine với vector ảnh. Kết quả được sắp theo khoảng cách tăng dần, đồng thời loại điểm dưới ngưỡng.
5. **Hiển thị.** Backend trả card sản phẩm cùng điểm tương đồng. Người dùng nhìn ảnh/giá/tên thay vì chỉ vector.

Điểm mạnh của chế độ này là giữ phong cách, phom, họa tiết và đặc điểm thị giác của ảnh mẫu. Điểm hạn chế là một yêu cầu thay đổi thuộc tính mà ảnh không thể hiện rõ (ví dụ “đổi sang màu trắng”) không nên dùng ảnh thuần; hãy dùng ảnh + chữ.

## 4. Tìm kiếm ảnh + chữ (Multimodal search)

### Đầu vào và API

- API: `POST /api/v1/search/multimodal`
- Multipart fields: `image` và `text_query` (1–512 ký tự).
- Tham số quan trọng: `image_weight = α`, từ 0 đến 1, mặc định 0,5.
- Tham số lọc: danh mục, màu, giới tính, khoảng giá, `min_similarity`. Khi không truyền, backend dùng ngưỡng chung do Admin cấu hình; `image_weight` cũng lấy alpha chung (mặc định 0,50), còn thanh trượt của người dùng là lựa chọn riêng cho truy vấn đó.

### Thuật toán weighted late fusion

Ảnh và chữ được mã hóa **độc lập** rồi mới kết hợp ở tầng vector (late fusion):

```text
v_img  = normalize(SigLIP2_image(ảnh))
v_text = normalize(SigLIP2_text(chữ đã chuẩn hóa))
v_q    = normalize(α × v_img + (1 - α) × v_text)
```

- `α = 1`: hoàn toàn ưu tiên ảnh, tương đương tìm bằng ảnh.
- `α = 0`: hoàn toàn ưu tiên chữ, tuy vẫn truy hồi trên index ảnh trong cách cài đặt hiện tại.
- `α = 0,5`: cân bằng phom/phong cách từ ảnh và ý định từ chữ.
- `α` cao (khoảng 0,65–0,85): khi ảnh là ràng buộc chính, chẳng hạn “giống đôi này nhưng rẻ hơn”.
- `α` thấp (khoảng 0,25–0,45): khi cần thay đổi mạnh theo chữ, chẳng hạn “giống mẫu này nhưng màu trắng, dành cho nữ”.

L2-normalize lần cuối là cần thiết: nếu không, độ dài vector sau cộng có thể làm cosine score không còn so sánh công bằng giữa các giá trị `α`.

### Các bước xử lý nghiệp vụ

1. Backend xác thực ảnh như tìm bằng ảnh; văn bản được cắt khoảng trắng và chuẩn hóa danh mục/màu/hãng/kiểu dáng bằng cùng bộ luật Text Search.
2. SigLIP 2 tạo hai vector 768 chiều; hệ thống kiểm tra đúng kích thước trước khi fusion.
3. Hệ thống tạo `v_q` theo công thức trên.
4. SQL áp các ràng buộc cứng từ tham số và từ câu chữ: danh mục, màu (có cả nhóm màu), hãng, cổ cao/thấp, giới tính, giá.
5. pgvector so `v_q` với **image embeddings**. Vì vậy ảnh quyết định sự giống nhau về diện mạo còn chữ vừa định hướng vector vừa được ép bằng filter khi có thuộc tính nhận diện được.
6. Với yêu cầu màu, ngưỡng similarity được nới tối đa xuống 0,40; không có màu thì tối đa 0,50. Mục tiêu là không bỏ hết sản phẩm có cùng kiểu nhưng khác màu — tình huống vốn làm khoảng cách thị giác lớn hơn.
7. API trả `image_weight`, `text_weight = 1 - α`, câu text và danh sách xếp hạng để giao diện giải thích được kết quả.

### Ví dụ

Người dùng tải ảnh sneaker đen và ghi `màu trắng để chạy bộ` với `α=0,6`:

- 60% lực xếp hạng giữ kiểu sneaker/đường nét của ảnh;
- 40% lực xếp hạng hướng về “chạy bộ”; 
- bộ lọc màu `White` và danh mục `Sports Shoes` được áp cứng nếu parser nhận diện;
- ngưỡng tự nới để các đôi trắng vẫn có cơ hội xuất hiện.

## 5. Dữ liệu, chỉ mục và vòng đời vector

Khi import catalog, script `backend/scripts/generate_embeddings.py` tạo vector text và image cho dữ liệu hiện có. Khi Admin tạo sản phẩm qua `POST /api/v1/products`, backend cũng sinh lại hai vector. `ProductEmbedding` ràng buộc một vector text/mô hình cho mỗi sản phẩm và một vector image/mô hình cho mỗi ảnh, giúp tránh trùng lặp chỉ mục.

Để ba chế độ hoạt động đúng, mỗi sản phẩm cần tối thiểu text embedding; hai chế độ có ảnh cần thêm image embedding. DB phải có extension pgvector, migration đã chạy, catalog có ảnh thực và model SigLIP 2 tải được. Lần đầu model có thể tải từ Hugging Face; các lần sau model được giữ cache trong tiến trình.

## 6. Ràng buộc, vận hành và điểm cần lưu ý

- Chỉ hỗ trợ catalog áo/giày và bộ từ đồng nghĩa đã khai báo; một kiểu diễn đạt mới có thể không được parser hiểu như mong muốn.
- Điểm cosine là điểm xếp hạng, không phải “xác suất sản phẩm đúng”. Ngưỡng cần được đánh giá thực nghiệm trên dữ liệu thực tế.
- Ảnh tìm kiếm không lưu; ảnh Admin upload sản phẩm được lưu ở `/app/uploads` trong container. Cần gắn volume nếu muốn ảnh upload còn sau khi tạo lại container.
- API tạo sản phẩm hiện vẫn trả thành công nếu sinh embedding lỗi (chỉ ghi cảnh báo). Sản phẩm đó xuất hiện khi duyệt catalog nhưng không chắc có mặt trong AI search; cần có cơ chế báo lỗi/queue và kiểm tra lại embedding.
- API sửa sản phẩm (`PATCH /products/{id}`) chưa tái tạo embedding. Nếu sửa tên, mô tả, màu, ảnh hoặc danh mục, vector cũ có thể không còn khớp; cần triển khai re-embedding khi cập nhật.
- Nút “tái lập vector” và “kiểm tra giá” trong Admin hiện chỉ là thông báo mô phỏng ở frontend, chưa gọi tác vụ backend. Thiết lập AI trong Admin lưu `localStorage`, không phải cấu hình server chung.

## 7. Bản đồ mã nguồn

| Thành phần | Tệp chính |
|---|---|
| Model/encoder | `ai/embedding/siglip2_encoder.py` |
| Chuẩn hóa câu truy vấn | `ai/search/query_normalization.py` |
| Text hybrid search | `ai/search/semantic_search.py` |
| Image search | `ai/search/image_search.py` |
| Multimodal fusion | `ai/search/multimodal_search.py` |
| REST endpoints và kiểm ảnh | `backend/app/api/v1/endpoints/search.py` |
| Lưu vector/cấu trúc sản phẩm | `backend/app/models/product.py` |
| Modal tìm kiếm/camera trên web | `frontend/app.js` |

## 8. Cách kiểm thử thủ công sau khi khởi động hệ thống

1. Mở `http://localhost:3000`, chờ catalog tải thành công và thử `giày Nike màu đen` ở ô tìm chữ.
2. Mở “Tìm kiếm AI”, tải một ảnh giày/áo JPEG, PNG hoặc WebP nhỏ hơn 10 MB; thử chế độ ảnh thuần.
3. Chuyển sang ảnh + chữ, dùng cùng ảnh và nhập `màu trắng` hoặc `dành cho nữ`; thử thay đổi thanh `α` để quan sát khác biệt.
4. Áp giá/màu/giới tính trên giao diện trước khi tìm để xác nhận ràng buộc lọc được giữ.
5. Đăng nhập Admin, tạo một sản phẩm có ảnh hợp lệ, rồi xác minh nó có hai vector trước khi tìm kiếm AI. Sau khi sửa dữ liệu sản phẩm, cần chạy re-embedding thủ công cho đến khi API update được cải thiện.
