"""
scripts/evaluate_model.py — Đánh giá Zero-shot Accuracy & Confusion Matrix cho SigLIP 2
Hoạt động độc lập trong Docker container hoặc trên host mà không cần cài thêm thư viện ngoài.
"""
import sys
from pathlib import Path

# Đảm bảo import được module app và ai dù chạy từ bất kỳ đâu
backend_dir = Path(__file__).resolve().parent.parent
workspace_dir = backend_dir.parent
for p in [str(backend_dir), str(workspace_dir)]:
    if p not in sys.path:
        sys.path.insert(0, p)

import numpy as np
from sqlalchemy import text
from app.db.session import SessionLocal
from app.api.v1.endpoints.search import _get_siglip2_encoder


def parse_embedding(emb):
    """Chuyển đổi pgvector string representation hoặc list thành numpy array."""
    if isinstance(emb, str):
        return np.fromstring(emb.strip("[] \t\r\n"), sep=",", dtype=np.float32)
    return np.array(emb, dtype=np.float32)


def compute_metrics(y_true, y_pred, categories):
    """Tính toán Accuracy, Precision, Recall, F1 và Confusion Matrix thuần túy không cần sklearn."""
    n_classes = len(categories)
    cat_to_idx = {c: i for i, c in enumerate(categories)}
    
    # 1. Confusion Matrix
    cm = np.zeros((n_classes, n_classes), dtype=int)
    for yt, yp in zip(y_true, y_pred):
        if yt in cat_to_idx and yp in cat_to_idx:
            cm[cat_to_idx[yt], cat_to_idx[yp]] += 1

    # 2. Precision, Recall, F1 cho từng lớp
    report_lines = []
    header = f"{'Category':<16} | {'Precision':<10} | {'Recall':<10} | {'F1-Score':<10} | {'Support':<8}"
    report_lines.append(header)
    report_lines.append("-" * len(header))

    total_tp = 0
    total_samples = len(y_true)
    f1_list = []

    for i, cat in enumerate(categories):
        tp = cm[i, i]
        fp = np.sum(cm[:, i]) - tp
        fn = np.sum(cm[i, :]) - tp
        support = np.sum(cm[i, :])

        precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * precision * recall) / (precision + recall) if (precision + recall) > 0 else 0.0

        total_tp += tp
        if support > 0:
            f1_list.append((f1, support))

        report_lines.append(f"{cat:<16} | {precision:<10.4f} | {recall:<10.4f} | {f1:<10.4f} | {support:<8d}")

    # Macro và Weighted F1
    report_lines.append("-" * len(header))
    macro_f1 = np.mean([f[0] for f in f1_list]) if f1_list else 0.0
    weighted_f1 = sum(f[0] * f[1] for f in f1_list) / total_samples if total_samples > 0 else 0.0
    acc = total_tp / total_samples if total_samples > 0 else 0.0

    report_lines.append(f"{'Accuracy':<16} | {'':<10} | {'':<10} | {acc:<10.4f} | {total_samples:<8d}")
    report_lines.append(f"{'Macro Avg':<16} | {'':<10} | {'':<10} | {macro_f1:<10.4f} | {total_samples:<8d}")
    report_lines.append(f"{'Weighted Avg':<16} | {'':<10} | {'':<10} | {weighted_f1:<10.4f} | {total_samples:<8d}")

    return cm, "\n".join(report_lines)


def evaluate_siglip2():
    db = SessionLocal()
    encoder = _get_siglip2_encoder()

    # 1. Định nghĩa tập nhãn danh mục (Classes)
    categories = [
        "T-Shirt",
        "Polo",
        "Casual Shoes",
        "Sports Shoes",
        "Sandals",
        "Sweatshirt",
        "Jacket"
    ]
    
    # Tạo Text Prompts tối ưu hóa ngữ nghĩa cho từng class
    prompts = [f"a photo of a {cat.lower()}" for cat in categories]
    print(f"[*] Đang mã hóa {len(categories)} class text prompts bằng SigLIP 2...")
    class_vectors = np.array(encoder.encode_texts(prompts)) # Shape: (7, 768)
    class_vectors = class_vectors / np.linalg.norm(class_vectors, axis=1, keepdims=True)

    # 2. Lấy dữ liệu ảnh và nhãn thực tế từ cơ sở dữ liệu
    print("[*] Đang nạp vector ảnh và nhãn Ground Truth từ PostgreSQL...")
    cats_clause = ", ".join(f"'{c}'" for c in categories)
    sql = text(f"""
        SELECT p.id, c.name as category_name, pe.embedding
        FROM products p
        JOIN categories c ON c.id = p.category_id
        JOIN product_embeddings pe ON pe.product_id = p.id
        WHERE pe.embedding_type = 'image'
          AND c.name IN ({cats_clause})
    """)
    rows = db.execute(sql).fetchall()
    print(f"[*] Tổng số mẫu hợp lệ để đánh giá: {len(rows)} sản phẩm.\n")

    y_true = []
    y_pred = []
    top3_correct = 0

    # 3. Suy luận (Inference) và tính toán độ tương đồng
    for prod_id, true_cat, emb in rows:
        img_vec = parse_embedding(emb)
        norm_val = np.linalg.norm(img_vec)
        if norm_val > 0:
            img_vec = img_vec / norm_val

        # Tính Cosine Similarity với 7 class: cos_sim = img_vec · class_vectors^T
        similarities = np.dot(class_vectors, img_vec) # Shape: (7,)
        
        # Top-1 prediction
        pred_idx = np.argmax(similarities)
        pred_cat = categories[pred_idx]
        
        y_true.append(true_cat)
        y_pred.append(pred_cat)

        # Top-3 prediction
        top3_indices = np.argsort(similarities)[-3:]
        top3_cats = [categories[i] for i in top3_indices]
        if true_cat in top3_cats:
            top3_correct += 1

    # 4. Tính toán các chỉ số thống kê
    y_true = np.array(y_true)
    y_pred = np.array(y_pred)
    
    top1_acc = np.mean(y_true == y_pred) * 100
    top3_acc = (top3_correct / len(y_true)) * 100
    
    print("=" * 66)
    print(f"📊 KẾT QUẢ ĐÁNH GIÁ MÔ HÌNH SIGLIP 2 (ZERO-SHOT CLASSIFICATION)")
    print("=" * 66)
    print(f"• Top-1 Accuracy: {top1_acc:.2f}%")
    print(f"• Top-3 Accuracy: {top3_acc:.2f}%\n")

    cm, report_str = compute_metrics(y_true, y_pred, categories)
    print("Chi tiết Precision, Recall, F1-Score từng danh mục:")
    print(report_str)

    # 5. Xuất ma trận nhầm lẫn (Confusion Matrix)
    print("\n" + "=" * 66)
    print("MA TRẬN NHẦM LẪN (CONFUSION MATRIX)")
    print("=" * 66)
    header = f"{'True \\ Pred':<14} | " + " | ".join([f"{c[:5]:>5s}" for c in categories])
    print(header)
    print("-" * len(header))
    for i, row in enumerate(cm):
        row_str = " | ".join([f"{val:5d}" for val in row])
        print(f"{categories[i][:14]:<14} | {row_str}")
    print("=" * 66)


if __name__ == "__main__":
    evaluate_siglip2()
