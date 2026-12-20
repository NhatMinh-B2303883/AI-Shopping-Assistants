console.log("%c[EAST & SOUL] Web UI v2.0 - Enter to Search Activated", "color: #10b981; font-weight: bold; font-size: 14px;");



/**

 * EAST & SOUL — Modern Minimalist Shopping Assistant

 * Hỗ trợ tìm kiếm đa phương thức: Từ khóa, AI Image, AI Multimodal, Quét mã QR

 * Tuân thủ đầy đủ Hợp đồng tích hợp Backend FastAPI & AI SigLIP 2

 */



// ==========================================================================

// 1. CẤU HÌNH API & QUY ƯỚC URL ẢNH (Mục 1 & 6)

// ==========================================================================

const _curHost = (window.location && window.location.hostname) ? window.location.hostname : "localhost";

const CONFIG = {
  API_BASE_URL: `http://${_curHost}:8000`,
  API_V1_URL: `http://${_curHost}:8000/api/v1`,
  PLACEHOLDER_IMAGE: "images/product-placeholder.png",
  MAX_UPLOAD_BYTES: 10 * 1024 * 1024, // 10 MB
  ALLOWED_IMAGE_TYPES: ["image/jpeg", "image/png", "image/webp"],
  DEFAULT_PAGE_SIZE: 12,
  AI_MIN_SIMILARITY: 0.70,
  AI_MULTIMODAL_ALPHA: 0.50
};





/**

 * Ghép URL tương đối với domain backend trước khi hiển thị (Mục 1.2)

 * @param {string|null|undefined} path - Đường dẫn ảnh từ API

 * @returns {string} URL hợp lệ

 */

function resolveImageUrl(path) {

  if (!path) return CONFIG.PLACEHOLDER_IMAGE;

  if (/^https?:\/\//i.test(path)) return path;

  return `${CONFIG.API_BASE_URL}/${path.replace(/^\/+/, "")}`;

}



/**

 * Xử lý an toàn giá sản phẩm có thể null/undefined (Mục 2)

 * @param {number|string|null|undefined} price 

 * @returns {string} Chuỗi hiển thị giá đã định dạng hoặc "Đang cập nhật"

 */

function formatProductPrice(price) {

  if (price === null || price === undefined || price === "" || isNaN(Number(price))) {

    return "Đang cập nhật";

  }

  return `${Number(price).toLocaleString("vi-VN")} đ`;

}



// Bảng ánh xạ tên màu ra mã hex để hiển thị chấm màu

const COLOR_HEX = {

  white: "#ffffff", black: "#18181b", pink: "#f472b6", navy: "#1e3a8a",

  blue: "#2563eb", coral: "#fb7185", grey: "#9ca3af", gray: "#9ca3af",

  yellow: "#eab308", beige: "#d6d3d1", brown: "#78350f", lavender: "#c084fc",

  olive: "#65a30d", green: "#16a34a", red: "#dc2626", orange: "#ea580c"

};



// ==========================================================================

// TRẠNG THÁI ỨNG DỤNG TOÀN CỤC

// ==========================================================================

let appState = {

  // Bộ lọc danh mục

  q: "",

  categoryId: null, // UUID hoặc null

  gender: "",

  color: "",

  colorsExpanded: false,

  minPrice: null,

  maxPrice: null,

  pricePreset: "all",

  sort: "", // "": Mặc định (Độ phù hợp), "price_asc", "price_desc"

  limit: CONFIG.DEFAULT_PAGE_SIZE,

  offset: 0,

  total: 0,



  // Dữ liệu từ Backend

  products: [],

  categories: [],

  categoryById: {},

  filters: { colors: [], genders: [], price: { min: null, max: null } },



  // Chế độ tìm kiếm: "catalog" hoặc "ai"

  activeMode: "catalog",

  aiResults: [],
  rawAiResults: [],

  aiMeta: null, // { type: 'image' | 'multimodal', query: '', weight: 0.5, total: 0 }



  // Modal tìm kiếm AI

  aiSelectedFile: null,

  aiSearchMode: "visual", // "visual" hoặc "multimodal"

  aiWeight: 0.5,



  // Xác thực người dùng (Mục 5)

  token: localStorage.getItem("es_auth_token") || null,

  currentUser: null,



  // Giỏ hàng & Voucher

  cart: [],

  appliedVoucher: null,



  // Trạng thái tải

  isLoading: false

};



const FREESHIP_THRESHOLD = 399000;

const $ = id => document.getElementById(id);

// Giỏ hàng được tách theo user ID. Khách chưa đăng nhập có một giỏ tạm riêng,
// vì vậy dữ liệu của tài khoản A không bao giờ hiển thị cho tài khoản B.
function cartStorageKey(user = appState.currentUser) {
  return user?.id ? `es_cart_v1_user_${user.id}` : "es_cart_v1_guest";
}

function saveCart() {
  try {
    const items = appState.cart
      .filter(item => item?.product?.id && Number.isInteger(item.qty) && item.qty > 0)
      .map(item => ({ product: item.product, qty: Math.min(item.qty, 99) }));
    localStorage.setItem(cartStorageKey(), JSON.stringify({ items, appliedVoucher: appState.appliedVoucher }));
  } catch (err) {
    console.warn("Không thể lưu giỏ hàng trên trình duyệt:", err);
  }
}

function loadCartForUser(user = appState.currentUser) {
  appState.cart = [];
  appState.appliedVoucher = null;
  try {
    const raw = localStorage.getItem(cartStorageKey(user));
    if (raw) {
      const saved = JSON.parse(raw);
      const items = Array.isArray(saved.items) ? saved.items : [];
      appState.cart = items
        .filter(item => item?.product?.id && Number.isFinite(Number(item.qty)) && Number(item.qty) > 0)
        .map(item => ({ product: item.product, qty: Math.min(Math.floor(Number(item.qty)), 99) }));
      if (saved.appliedVoucher?.code === "SOUL20") {
        appState.appliedVoucher = { code: "SOUL20", discountPercent: 20 };
      }
    }
  } catch (err) {
    console.warn("Không thể khôi phục giỏ hàng đã lưu:", err);
  }

  const promoTag = $("promo-applied-tag");
  if (promoTag) promoTag.classList.toggle("hidden", !appState.appliedVoucher);
  updateCartBadge();
  renderCart();
}



// ==========================================================================

// KHỞI TẠO ỨNG DỤNG

// ==========================================================================

document.addEventListener("DOMContentLoaded", async () => {

  setupGlobalKeys();

  setupSearchInput();

  setupImageDropzone();

  await checkAuthSession();
  await loadGlobalAiSearchSettings();
  await handleSepayReturnFromUrl();



  // Tải đồng thời Categories và Filters từ backend trước khi tải danh sách sản phẩm

  await Promise.allSettled([

    loadCategories(),

    loadFilters()

  ]);



  loadProducts();



  // Đóng dropdown tài khoản khi click ngoài

  document.addEventListener("click", e => {

    const wrap = $("user-trigger-wrap");

    const menu = $("user-dropdown-menu");

    if (wrap && menu && !wrap.contains(e.target)) {

      menu.classList.add("hidden");

    }

  });

});



function setupGlobalKeys() {

  document.addEventListener("keydown", e => {

    if (e.key === "Escape") {

      closeImageSearchModal();

      closeDetailModal();

      closeAuthModal();

      if ($("cart-drawer").classList.contains("open")) toggleCartDrawer();

      const menu = $("user-dropdown-menu");

      if (menu) menu.classList.add("hidden");

    } else if (e.key === "/" && document.activeElement !== $("main-search-input")) {

      e.preventDefault();

      $("main-search-input").focus();

    }

  });

}



// ==========================================================================

// 2. TẢI DỮ LIỆU TỪ BACKEND FASTAPI (Mục 4)

// ==========================================================================



/**

 * Tải danh mục sản phẩm từ GET /api/v1/categories

 */

async function loadCategories() {

  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/categories`);

    if (!res.ok) throw new Error("Không thể tải danh mục");

    const data = await res.json();

    appState.categories = data;

    appState.categoryById = Object.fromEntries(data.map(c => [c.id, c]));



    // Cập nhật số lượng sản phẩm thực tế theo danh mục chính từ backend

    const rootClothing = data.find(c => c.name.toLowerCase() === "clothing" && !c.parent_id);

    const rootShoes = data.find(c => c.name.toLowerCase() === "shoes" && !c.parent_id);



    const [clothingRes, shoesRes] = await Promise.allSettled([

      rootClothing ? fetch(`${CONFIG.API_V1_URL}/products?category_id=${rootClothing.id}&limit=1`) : null,

      rootShoes ? fetch(`${CONFIG.API_V1_URL}/products?category_id=${rootShoes.id}&limit=1`) : null

    ]);



    if (clothingRes.status === "fulfilled" && clothingRes.value && clothingRes.value.ok) {

      const cData = await clothingRes.value.json();

      appState.clothingTotal = cData.total;

      if ($("count-ao")) $("count-ao").textContent = cData.total;

    }

    if (shoesRes.status === "fulfilled" && shoesRes.value && shoesRes.value.ok) {

      const sData = await shoesRes.value.json();

      appState.shoesTotal = sData.total;

      if ($("count-giay")) $("count-giay").textContent = sData.total;

    }

  } catch (err) {

    console.warn("Chưa kết nối được API categories:", err.message);

  }

}



/**

 * Tải facet bộ lọc từ GET /api/v1/products/filters (Mục 4.2)

 */

async function loadFilters() {

  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/products/filters`);

    if (!res.ok) throw new Error("Không thể tải bộ lọc");

    const data = await res.json();

    appState.filters = data;

    renderDynamicFacets(data);

  } catch (err) {

    console.warn("Chưa kết nối được API filters:", err.message);

  }

}



/**

 * Hiển thị các facet động (Giới tính, Màu sắc, Khoảng giá) lên giao diện

 */

function renderDynamicFacets(filters) {

  // 1. Cập nhật giới tính

  const genderSelect = $("gender-filter-select");

  if (genderSelect && filters.genders && filters.genders.length > 0) {

    const options = [`<option value="">Tất cả giới tính</option>`];

    filters.genders.forEach(g => {

      const label = g.toLowerCase() === "men" ? "Nam" : (g.toLowerCase() === "women" ? "Nữ" : g);

      options.push(`<option value="${g}">${label}</option>`);

    });

    genderSelect.innerHTML = options.join("");

  }



  // 2. Cập nhật màu sắc (Mặc định 8 màu, hỗ trợ mở rộng/thu gọn)

  const colorsList = $("facet-colors-list");

  if (colorsList && filters.colors && filters.colors.length > 0) {

    const allColors = filters.colors;

    const MAX_DEFAULT = 8;

    let visibleColors = allColors;

    const isExpandable = allColors.length > MAX_DEFAULT;

    let hiddenCount = 0;



    if (isExpandable && !appState.colorsExpanded) {

      // Lấy 8 màu đầu tiên

      visibleColors = allColors.slice(0, MAX_DEFAULT);



      // Màu đang được chọn luôn hiện, kể cả khi nằm ngoài 8 màu đầu

      if (appState.color) {

        const isSelectedVisible = visibleColors.some(

          c => c.toLowerCase() === appState.color.toLowerCase()

        );

        if (!isSelectedVisible) {

          const selectedColor = allColors.find(

            c => c.toLowerCase() === appState.color.toLowerCase()

          );

          if (selectedColor) {

            visibleColors.push(selectedColor);

          }

        }

      }



      hiddenCount = allColors.length - visibleColors.length;

    }



    let pillsHtml = visibleColors.map(col => {

      const hex = COLOR_HEX[col.toLowerCase()] || "#94a3b8";

      const isActive = appState.color && appState.color.toLowerCase() === col.toLowerCase();

      return `

        <button class="facet-color-pill ${isActive ? 'active' : ''}" onclick="toggleColorFilter('${col}')" title="Lọc màu ${col}">

          <span class="facet-color-dot" style="background:${hex};"></span>

          <span>${col}</span>

        </button>

      `;

    }).join("");



    if (isExpandable) {

      if (!appState.colorsExpanded && hiddenCount > 0) {

        pillsHtml += `

          <button class="facet-color-more-btn" onclick="toggleColorsExpanded()" title="Xem thêm ${hiddenCount} màu khác">

            +${hiddenCount} màu

          </button>

        `;

      } else if (appState.colorsExpanded) {

        pillsHtml += `

          <button class="facet-color-more-btn" onclick="toggleColorsExpanded()" title="Thu gọn danh sách màu">

            Thu gọn &laquo;

          </button>

        `;

      }

    }



    colorsList.innerHTML = pillsHtml;

  }





  // 3. Cập nhật thanh trượt giá thực tế t�� dữ liếu backend

  if (filters.price && filters.price.max != null) {

    const maxVal = Math.ceil(Number(filters.price.max) / 100000) * 100000;

    const minVal = filters.price.min != null ? Math.floor(Number(filters.price.min)) : 0;

    const slider = $("price-range-input");

    if (slider) {

      slider.min = minVal;

      slider.max = maxVal;

      appState.priceRangeMax = maxVal;

      appState.priceRangeMin = minVal;

      if (appState.pricePreset === "all") {

        // Preset 'all': slider o vi tri max, hien 'Tat ca', KHONG ap filter

        slider.value = maxVal;

        if ($("price-max-display")) $("price-max-display").textContent = "Tất cả";

      } else if (appState.maxPrice != null && appState.maxPrice > maxVal) {

        appState.maxPrice = maxVal;

        slider.value = maxVal;

        if ($("price-max-display")) $("price-max-display").textContent = formatProductPrice(maxVal);

      }

    }

  }

}



/**

 * Lấy danh sách sản phẩm từ backend với phân trang và bộ lọc (Mục 4.1)

 * GET /api/v1/products?q=...&category_id=...&gender=...&color=...&min_price=...&max_price=...&sort=...&limit=...&offset=...

 */

async function loadProducts(resetOffset = false) {

  if (resetOffset) {

    appState.offset = 0;

  }



  // 1. TÌM KIẾM NGỮ NGHĨA AI (SigLIP 2 Semantic Text Search)

  // Khi người dùng gõ từ khóa vào ô tìm kiếm -> gọi trực tiếp API AI

  if (appState.q && appState.q.trim()) {

    setLoadingGrid(true);

    try {

      const params = new URLSearchParams();

      params.set("q", appState.q.trim());

      params.set("top_k", 40);
      // Ngưỡng mặc định được backend lấy từ cấu hình AI chung của Admin.

      if (appState.categoryId) params.set("category_id", appState.categoryId);

      if (appState.gender) params.set("gender", appState.gender);

      if (appState.color) params.set("color", appState.color);

      if (appState.sort && appState.sort !== "default") params.set("sort", appState.sort);

      if (appState.pricePreset !== "all") {

        if (appState.minPrice != null) params.set("min_price", appState.minPrice);

        if (appState.maxPrice != null) params.set("max_price", appState.maxPrice);

      }



      const res = await fetch(`${CONFIG.API_V1_URL}/search/text?${params.toString()}`);

      if (!res.ok) throw new Error(`Lỗi Semantic Search: ${res.status}`);



      const data = await res.json();

      let items = data.results || [];

      if (appState.sort === "price_asc") {

        items.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));

      } else if (appState.sort === "price_desc") {

        items.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));

      }

      appState.activeMode = "ai";

      appState.aiSearchMode = "semantic";

      appState.rawAiResults = [...items];
      appState.aiResults = [...items];

      appState.aiMeta = {

        query: data.query,

        inferred_category: data.inferred_category,

        inferred_color: data.inferred_color,

        inferred_brand: data.inferred_brand,

        is_in_scope: data.is_in_scope,

        total: (data.results || []).length

      };



      // Cập nhật Banner thông báo kết quả tìm kiếm (giao diện thân thiện với khách hàng)

      const banner = $("ai-active-banner");

      const bannerBadge = $("ai-banner-badge");

      const bannerText = $("ai-banner-text");

      if (banner) {

        banner.classList.remove("hidden");

        if (bannerBadge) bannerBadge.textContent = "Tìm kiếm sản phẩm";

        let intentParts = [];

        if (data.inferred_category) intentParts.push(`danh mục <strong>${data.inferred_category}</strong>`);

        if (data.inferred_color) intentParts.push(`màu <strong>${data.inferred_color}</strong>`);

        if (data.inferred_brand) intentParts.push(`thương hiệu <strong>${data.inferred_brand.toUpperCase()}</strong>`);

        const intentStr = intentParts.length ? ` · Gợi ý theo ${intentParts.join(", ")}` : "";

        if (bannerText) {

          bannerText.innerHTML = `Kết quả cho: <strong>"${data.query}"</strong> (${(data.results || []).length} sản phẩm)${intentStr}`;

        }

      }



      renderAiResults();

      scrollToResults();

      return;

    } catch (err) {

      console.warn("Lỗi Semantic Search API, fallback về catalog:", err);

      // Fallback xuống danh mục chuẩn nếu API gặp sự cố

    } finally {

      setLoadingGrid(false);

    }

  }



  // 2. Nếu đang xem kết quả tìm kiếm AI (Image / Multimodal) và không có từ khóa mới

  if (appState.activeMode === "ai") {

    renderAiResults();

    return;

  }



  // Ẩn banner AI nếu đang ở chế độ xem catalog thông thường

  const banner = $("ai-active-banner");

  if (banner && appState.activeMode !== "ai") banner.classList.add("hidden");



  setLoadingGrid(true);



  try {

    const params = new URLSearchParams();

    if (appState.categoryId) params.set("category_id", appState.categoryId);

    if (appState.gender) params.set("gender", appState.gender);

    if (appState.color) params.set("color", appState.color);

    if (appState.pricePreset !== "all") {

      if (appState.minPrice != null) params.set("min_price", appState.minPrice);

      if (appState.maxPrice != null) params.set("max_price", appState.maxPrice);

    }

    if (appState.sort && appState.sort !== "default") params.set("sort", appState.sort);

    params.set("limit", appState.limit);

    params.set("offset", appState.offset);



    const res = await fetch(`${CONFIG.API_V1_URL}/products?${params.toString()}`);

    if (!res.ok) throw new Error(`Lỗi API: ${res.status}`);



    const data = await res.json();

    appState.products = data.items || [];

    appState.total = data.total || 0;

    appState.limit = data.limit || CONFIG.DEFAULT_PAGE_SIZE;

    appState.offset = data.offset || 0;



    if (!appState.categoryId && !appState.q && !appState.gender && !appState.color && appState.minPrice == null && appState.maxPrice == null) {

      if ($("count-all")) $("count-all").textContent = data.total ?? 0;

    }



    renderCatalog();

    renderPagination();

  } catch (err) {

    console.error("Lỗi tải sản phẩm:", err);

    $("product-grid").innerHTML = `

      <div class="loading-block" style="grid-column: 1 / -1; padding: 40px 10px;">

        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" style="margin-bottom:12px;">

          <circle cx="12" cy="12" r="10"></circle>

          <line x1="12" y1="8" x2="12" y2="12"></line>

          <line x1="12" y1="16" x2="12.01" y2="16"></line>

        </svg>

        <p style="font-weight:600; color:var(--ink);">Không thể tải danh sách sản phẩm</p>

        <p style="font-size:0.85rem; color:var(--text-muted); margin-top:4px;">

          Hãy kiểm tra backend FastAPI đã khởi động tại <code>${CONFIG.API_BASE_URL}</code>.

        </p>

        <button class="btn btn-sm btn-primary" onclick="loadProducts()" style="margin-top:14px;">Thử lại</button>

      </div>

    `;

    $("result-count").textContent = "0 sản phẩm";

    $("empty-state").classList.add("hidden");

    $("pagination-wrap").classList.add("hidden");

  } finally {

    setLoadingGrid(false);

  }

}



function setLoadingGrid(isLoading) {

  appState.isLoading = isLoading;

  const grid = $("product-grid");

  if (isLoading && (!appState.products || appState.products.length === 0)) {

    grid.innerHTML = `

      <div class="loading-block" style="grid-column: 1 / -1; padding: 60px 0;">

        <span class="spinner" style="border-color: rgba(15, 23, 42, 0.2); border-top-color: var(--ink); width:28px; height:28px;"></span>

        <p style="margin-top:14px; font-weight:500;">Đang kết nối cơ sở dữ liệu sản phẩm...</p>

      </div>

    `;

  }

}



// ==========================================================================

// 3. RENDER CATALOG & THẺ SẢN PHẨM (Mục 1.2 & 2)

// ==========================================================================



function renderCatalog() {

  const items = appState.products || [];

  const grid = $("product-grid");



  $("result-count").textContent = `${appState.total} sản phẩm`;

  if ($("count-all") && !appState.categoryId && !appState.q) $("count-all").textContent = appState.total;

  $("empty-state").classList.toggle("hidden", items.length > 0);

  $("pagination-wrap").classList.toggle("hidden", items.length === 0);



  // Sync category pills state

  document.querySelectorAll(".nav-item").forEach(b => {

    b.classList.toggle("active", b.dataset.cat === (appState.categoryTab || "all"));

  });

  document.querySelectorAll(".pill-btn").forEach(b => {

    b.classList.toggle("active", b.dataset.catPill === (appState.categoryTab || "all"));

  });



  if (items.length === 0) {

    grid.innerHTML = "";

    return;

  }



  grid.innerHTML = items.map(p => {

    // Mục 1.2: Ưu tiên ảnh tối ưu image_web_url cho danh sách thẻ sản phẩm

    const primaryImg = p.images?.find(i => i.is_primary) || p.images?.[0];

    const cardImgUrl = resolveImageUrl(primaryImg?.image_web_url ?? primaryImg?.image_url);



    // Mục 2: Xử lý an toàn giá sản phẩm null

    const priceDisplay = formatProductPrice(p.price);



    const subName = p.category?.name || "";

    const colorHex = COLOR_HEX[(p.color || "").toLowerCase()] || "#94a3b8";



    // AI score badge nếu có

    const scoreBadge = typeof p.score === "number"

      ? `<div class="ai-score-badge"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/></svg> Độ tương đồng: ${(p.score * 100).toFixed(1)}%</div>`

      : "";



    return `

      <article class="card">

        <div class="thumb" onclick="openDetailModal('${p.id}')">

          <img src="${cardImgUrl}" alt="${p.name}" loading="lazy" onerror="this.onerror=null; this.src='${CONFIG.PLACEHOLDER_IMAGE}';">

          <!-- Floating Action Bar on hover -->

          <div class="card-actions-bar">

            <button class="card-action-btn" onclick="event.stopPropagation(); openDetailModal('${p.id}')">

              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

                <circle cx="11" cy="11" r="8"></circle>

                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>

              </svg>

              Xem chi tiết

            </button>

            <button class="card-action-btn" onclick="event.stopPropagation(); findSimilarProducts('${p.id}')">

              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>

              </svg>

              Tìm tương tự

            </button>

          </div>

        </div>



        <div class="card-info">

          ${scoreBadge}

          <span class="card-label">${subName || "Thời trang nam"}</span>

          <h3 onclick="openDetailModal('${p.id}')">${p.name}</h3>



          <div class="dots" title="Màu: ${p.color || 'Đang cập nhật'}">

            <span class="dot" style="background:${colorHex}"></span>

            ${p.gender ? `<span style="font-size:0.75rem; color:var(--text-muted); margin-left:4px;">(${p.gender})</span>` : ""}

          </div>



          <div class="price-row">

            <span class="price">${priceDisplay}</span>

          </div>

        </div>

      </article>

    `;

  }).join("");

}



/**

 * Hiển thị kết quả tìm kiếm AI (Visual Search hoặc Multimodal Search) (Mục 3.3)

 */


/**
 * Lọc và sắp xếp kết quả AI Search (Visual / Multimodal / Semantic) tại client
 * Giữ nguyên kết quả gốc rawAiResults khi kéo thanh trượt giá hoặc đổi bộ lọc
 */
function applyAiFilters() {
  if (!appState.rawAiResults || appState.rawAiResults.length === 0) {
    if (appState.aiResults && appState.aiResults.length > 0) {
      appState.rawAiResults = [...appState.aiResults];
    } else {
      return;
    }
  }

  let filtered = [...appState.rawAiResults];

  // 1. Lọc theo khoảng giá
  if (appState.minPrice != null) {
    filtered = filtered.filter(item => item.price != null && Number(item.price) >= appState.minPrice);
  }
  if (appState.maxPrice != null) {
    filtered = filtered.filter(item => item.price != null && Number(item.price) <= appState.maxPrice);
  }

  // 2. Lọc theo màu sắc (nếu người dùng chọn màu)
  if (appState.color) {
    const c = appState.color.toLowerCase();
    filtered = filtered.filter(item => item.color && item.color.toLowerCase().includes(c));
  }

  // 3. Lọc theo giới tính (nếu người dùng chọn giới tính)
  if (appState.gender) {
    const g = appState.gender.toLowerCase();
    filtered = filtered.filter(item => item.gender && item.gender.toLowerCase().includes(g));
  }

  // 4. Sắp xếp: Chỉ sắp xếp theo giá khi người dùng chủ động chọn; Mặc định giữ nguyên 100% Rank AI
  if (appState.sort === "price_asc") {
    filtered.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
  } else if (appState.sort === "price_desc") {
    filtered.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
  } else {
    // Mặc định: Giữ nguyên thứ tự Rank ban đầu từ AI (theo cosine similarity cao nhất đứng đầu)
    filtered.sort((a, b) => (Number(b.similarity) || 0) - (Number(a.similarity) || 0));
  }

  appState.aiResults = filtered;
  renderAiResults();
  updateFilterIndicator();

  // Đảm bảo banner AI luôn hiển thị và cập nhật số lượng
  const banner = $("ai-active-banner");
  if (banner) banner.classList.remove("hidden");

  const bannerText = $("ai-banner-text");
  if (bannerText && appState.aiMeta) {
    const totalRaw = appState.rawAiResults.length;
    const currentCount = filtered.length;
    const isFiltered = currentCount !== totalRaw;

    if (appState.aiMeta.type === "multimodal") {
      const filterNote = isFiltered ? ` (Lọc còn <strong>${currentCount}/${totalRaw}</strong> sp theo giá)` : ` (${totalRaw} sp tương đồng)`;
      bannerText.innerHTML = `Kết quả cho ảnh kèm mô tả: <strong>"${appState.aiMeta.query || ''}"</strong>${filterNote}`;
    } else {
      bannerText.innerHTML = `Tìm thấy <strong>${currentCount} sản phẩm tương đồng</strong> qua vector đặc trưng ảnh${isFiltered ? ` (lọc từ ${totalRaw} sp)` : ''}`;
    }
  }
}

function renderAiResults() {

  const items = appState.aiResults || [];

  const grid = $("product-grid");



  $("result-count").textContent = `${items.length} sản phẩm phù hợp`;

  $("empty-state").classList.toggle("hidden", items.length > 0);

  $("pagination-wrap").classList.add("hidden"); // AI search trả về top_k cố định



  if (items.length === 0) {

    grid.innerHTML = "";

    if (appState.aiMeta && appState.aiMeta.is_in_scope === false) {

      $("empty-title").textContent = `Không tìm thấy sản phẩm cho "${appState.aiMeta.query}"`;

      $("empty-desc").innerHTML = `Hệ thống EAST & SOUL hiện chuyên biệt tìm kiếm các sản phẩm <strong>Quần áo (Clothing)</strong> và <strong>Giày dép (Shoes)</strong>.<br>Vui lòng nhập từ khóa liên quan đến áo, giày dép hoặc thương hiệu của cửa hàng (ví dụ: <em>áo thun, hoodie, sneaker, giày thể thao, Nike, Puma...</em>).`;

    } else {

      $("empty-title").textContent = "Không tìm thấy sản phẩm phù hợp";

      $("empty-desc").textContent = "Thử tìm bằng từ khóa khác hoặc xóa bộ lọc để xem toàn bộ sản phẩm.";

    }

    return;

  }



  grid.innerHTML = items.map(item => {

    // Schema SearchResultItem: product_id, name, description, gender, color, price, category_name, primary_image_url, score

    const cardImgUrl = resolveImageUrl(item.primary_image_url);

    const priceDisplay = formatProductPrice(item.price);

    const scorePct = typeof item.score === "number" ? (item.score * 100).toFixed(1) : "0.0";

    const colorHex = COLOR_HEX[(item.color || "").toLowerCase()] || "#94a3b8";



    return `

      <article class="card">

        <div class="thumb" onclick="openDetailModal('${item.product_id}')">

          <img src="${cardImgUrl}" alt="${item.name}" loading="lazy" onerror="this.onerror=null; this.src='${CONFIG.PLACEHOLDER_IMAGE}';">



          <div class="card-actions-bar">

            <button class="card-action-btn" onclick="event.stopPropagation(); openDetailModal('${item.product_id}')">

              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

                <circle cx="11" cy="11" r="8"></circle>

                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>

              </svg>

              Xem chi tiết

            </button>

          </div>

        </div>



        <div class="card-info">

          <span class="card-label">${item.category_name || "Thời trang"}</span>

          <h3 onclick="openDetailModal('${item.product_id}')">${item.name}</h3>



          <div class="dots" title="Màu: ${item.color || ''}">

            <span class="dot" style="background:${colorHex}"></span>

            ${item.gender ? `<span style="font-size:0.75rem; color:var(--text-muted); margin-left:4px;">(${item.gender})</span>` : ""}

          </div>



          <div class="price-row">

            <span class="price">${priceDisplay}</span>

          </div>

        </div>

      </article>

    `;

  }).join("");

}



// ==========================================================================

// 4. PHÂN TRANG PHÍA SERVER (Mục 4.1)

// ==========================================================================

function renderPagination() {

  const total = appState.total;

  const limit = appState.limit;

  const offset = appState.offset;



  if (total <= limit) {

    $("pagination-wrap").classList.add("hidden");

    return;

  }

  $("pagination-wrap").classList.remove("hidden");



  const currentPage = Math.floor(offset / limit) + 1;

  const totalPages = Math.ceil(total / limit);

  const startItem = offset + 1;

  const endItem = Math.min(offset + limit, total);



  $("pagination-info").innerHTML = `Hiển thị <strong>${startItem}</strong> – <strong>${endItem}</strong> trên <strong>${total}</strong> sản phẩm`;



  const ctrl = $("pagination-controls");

  let btns = [];



  // Nút Trang trước

  btns.push(`

    <button class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="goToPage(${currentPage - 1})" aria-label="Trang trước">

      &lsaquo;

    </button>

  `);



  // Sinh các nút số trang (tối đa 5 số)

  let startP = Math.max(1, currentPage - 2);

  let endP = Math.min(totalPages, startP + 4);

  if (endP - startP < 4) startP = Math.max(1, endP - 4);



  if (startP > 1) {

    btns.push(`<button class="page-btn" onclick="goToPage(1)">1</button>`);

    if (startP > 2) btns.push(`<span style="padding:0 4px; color:var(--text-muted);">…</span>`);

  }



  for (let p = startP; p <= endP; p++) {

    btns.push(`

      <button class="page-btn ${p === currentPage ? 'active' : ''}" onclick="goToPage(${p})">${p}</button>

    `);

  }



  if (endP < totalPages) {

    if (endP < totalPages - 1) btns.push(`<span style="padding:0 4px; color:var(--text-muted);">…</span>`);

    btns.push(`<button class="page-btn" onclick="goToPage(${totalPages})">${totalPages}</button>`);

  }



  // Nút Trang tiếp theo

  btns.push(`

    <button class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="goToPage(${currentPage + 1})" aria-label="Trang sau">

      &rsaquo;

    </button>

  `);



  ctrl.innerHTML = btns.join("");

}



function goToPage(page) {

  appState.offset = (page - 1) * appState.limit;

  loadProducts();

  const catalogEl = document.querySelector(".catalog");

  if (catalogEl) {

    catalogEl.scrollIntoView({ behavior: "smooth", block: "start" });

  }

}



// ==========================================================================

// 5. BỘ LỌC, TÌM KIẾM TỪ KHÓA & SẮP XẾP (Mục 4.1 & 4.2)

// ==========================================================================



const SEARCH_AUTOCOMPLETE_PHRASES = [
  // Tiếng Việt
  { text: "áo thun", en: "tshirt", note: "T-Shirt" },
  { text: "áo thun nam", en: "tshirt men", note: "" },
  { text: "áo thun nữ", en: "tshirt women", note: "" },
  { text: "áo thun đen", en: "tshirt black", note: "" },
  { text: "áo thun trắng", en: "tshirt white", note: "" },
  { text: "áo polo", en: "polo", note: "Polo Shirt" },
  { text: "áo polo nam", en: "polo men", note: "" },
  { text: "áo polo trắng", en: "polo white", note: "" },
  { text: "áo khoác", en: "jacket", note: "Jacket" },
  { text: "áo khoác nam", en: "jacket men", note: "" },
  { text: "áo khoác thể thao", en: "jacket sports", note: "" },
  { text: "áo nỉ", en: "sweatshirt", note: "Sweatshirt" },
  { text: "áo nỉ hoodie", en: "hoodie", note: "Hoodie" },
  { text: "áo nỉ nam", en: "sweatshirt men", note: "" },
  { text: "áo nỉ nữ", en: "sweatshirt women", note: "" },
  { text: "áo sơ mi", en: "shirt", note: "Shirt" },
  { text: "áo sơ mi nam", en: "shirt men", note: "" },
  { text: "giày thể thao", en: "sports shoes", note: "Sneaker" },
  { text: "giày sneaker", en: "sneaker", note: "Sneaker" },
  { text: "giày chạy bộ", en: "running shoes", note: "Running" },
  { text: "giày nam", en: "shoes men", note: "" },
  { text: "giày nữ", en: "shoes women", note: "" },
  { text: "dép quai hậu", en: "sandals", note: "Sandals" },
  { text: "dép crocs", en: "crocs", note: "Crocs" },
  { text: "quần short", en: "shorts", note: "Shorts" },
  { text: "quần dài", en: "trousers", note: "Trousers" },
  { text: "váy nữ", en: "dress", note: "Dress" },
  // English
  { text: "t-shirt", en: "tshirt", note: "Áo thun" },
  { text: "t-shirt men", en: "tshirt men", note: "" },
  { text: "t-shirt white", en: "tshirt white", note: "" },
  { text: "t-shirt black", en: "tshirt black", note: "" },
  { text: "polo shirt", en: "polo", note: "Áo polo" },
  { text: "hoodie", en: "hoodie", note: "Áo hoodie" },
  { text: "sweatshirt", en: "sweatshirt", note: "Áo nỉ" },
  { text: "jacket", en: "jacket", note: "Áo khoác" },
  { text: "sneaker", en: "sneaker", note: "Giày sneaker" },
  { text: "sports shoes", en: "sports shoes", note: "Giày thể thao" },
  { text: "sandals", en: "sandals", note: "Dép quai hậu" },
  { text: "trousers", en: "trousers", note: "Quần dài" },
  { text: "shorts", en: "shorts", note: "Quần short" },
  { text: "nike", en: "nike", note: "Thương hiệu" },
  { text: "puma", en: "puma", note: "Thương hiệu" },
  { text: "adidas", en: "adidas", note: "Thương hiệu" },
  { text: "crocs", en: "crocs", note: "Thương hiệu" },
];

const VI_TO_EN_PRODUCT_TERMS = [
  ["áo thun", "tshirt"],
  ["áo phông", "tshirt"],
  ["áo polo", "polo"],
  ["áo khoác", "jacket"],
  ["áo nỉ", "sweatshirt"],
  ["áo sơ mi", "shirt"],
  ["giày thể thao", "sports shoes"],
  ["giày chạy bộ", "running"],
  ["giày", "shoes"],
  ["dép", "sandals"],
  ["quần short", "shorts"],
  ["quần dài", "trousers"],
  ["váy", "dress"],
  ["nam", "men"],
  ["nữ", "women"],
  ["đen", "black"],
  ["trắng", "white"],
  ["xanh", "blue"],
  ["đỏ", "red"],
];

function _normalizeViSearch(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

function _toCatalogSearchQuery(rawQuery) {
  let q = _normalizeViSearch(rawQuery);
  for (const [vi, en] of VI_TO_EN_PRODUCT_TERMS) {
    const normVi = _normalizeViSearch(vi);
    if (q.includes(normVi)) {
      q = q.replace(normVi, en);
    }
  }
  return q.trim();
}

function _formatGoogleSuggestionHtml(suggestionText, rawQuery) {
  const normSug = _normalizeViSearch(suggestionText);
  const normQ = _normalizeViSearch(rawQuery);
  if (normQ && normSug.startsWith(normQ) && suggestionText.length >= rawQuery.trim().length) {
    const typedLen = rawQuery.trim().length;
    const prefix = suggestionText.slice(0, typedLen);
    const suffix = suggestionText.slice(typedLen);
    return `<span class="ss-typed">${orderHistoryEscape(prefix)}</span><strong class="ss-completion">${orderHistoryEscape(suffix)}</strong>`;
  }
  return `<strong class="ss-completion">${orderHistoryEscape(suggestionText)}</strong>`;
}

let _suggestTimer = null;
let _suggestAbort = null;
let _suggestActiveIdx = -1;

function hideSearchSuggestions() {
  const box = $("search-suggestions");
  if (box) box.classList.add("hidden");
  _suggestActiveIdx = -1;
}

function selectSearchSuggestion(keyword) {
  const input = $("main-search-input");
  if (input) input.value = keyword;
  hideSearchSuggestions();
  executeSearch();
}

async function updateSearchSuggestions(rawVal) {
  const box = $("search-suggestions");
  if (!box) return;
  const query = (rawVal || "").trim();
  if (!query) {
    hideSearchSuggestions();
    return;
  }

  const normQ = _normalizeViSearch(query);
  const qTokens = normQ.split(" ").filter(Boolean);

  // 1. Gợi ý theo đúng tiền tố người dùng đang gõ (kiểu Google Autocomplete)
  const catPhrases = (appState.categories || [])
    .filter(c => c?.name)
    .map(c => ({ text: c.name.toLowerCase(), en: c.name.toLowerCase(), note: "Danh mục" }));

  const allCandidates = [...SEARCH_AUTOCOMPLETE_PHRASES, ...catPhrases];

  const scored = [];
  const seen = new Set();
  for (const item of allCandidates) {
    const normText = _normalizeViSearch(item.text);
    const normNote = _normalizeViSearch(item.note || "");
    if (seen.has(normText)) continue;

    // Mọi từ người dùng đã gõ đều phải khớp trong gợi ý
    const words = normText.split(" ");
    const allTokensMatch = qTokens.every((tok, idx) => {
      if (idx === qTokens.length - 1) {
        return words.some(w => w.startsWith(tok)) || normText.includes(tok);
      }
      return words.some(w => w === tok || w.startsWith(tok));
    });
    if (!allTokensMatch) continue;

    let rank = 0;
    if (normText === normQ) rank = 100;
    else if (normText.startsWith(normQ)) rank = 90;
    else if (words.some(w => w.startsWith(qTokens[0]))) rank = 60;
    else rank = 30;

    // Nếu người dùng gõ nhiều từ (vd "áo nỉ"), ưu tiên tuyệt đối gợi ý bắt đầu bằng cụm đó
    if (qTokens.length > 1 && !normText.startsWith(normQ) && !normNote.startsWith(normQ)) {
      continue;
    }

    seen.add(normText);
    scored.push({ ...item, rank });
  }

  scored.sort((a, b) => b.rank - a.rank || a.text.length - b.text.length);

  // Nếu người dùng gõ cụm cụ thể mà chưa có biến thể, gợi ý mở rộng tự nhiên như Google (nam / nữ / đen / trắng)
  const topKeywords = scored.slice(0, 6);
  if (topKeywords.length > 0 && topKeywords.length < 4 && qTokens.length >= 2) {
    const base = query.trim().toLowerCase();
    const isVi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]|^(ao|quan|giay|dep|vay)\b/i.test(normQ);
    const suffixes = isVi ? ["nam", "nữ", "đen", "trắng"] : ["men", "women", "black", "white"];
    for (const suf of suffixes) {
      const candidate = `${base} ${suf}`;
      const normCand = _normalizeViSearch(candidate);
      if (!seen.has(normCand)) {
        seen.add(normCand);
        topKeywords.push({ text: candidate, note: "" });
      }
      if (topKeywords.length >= 5) break;
    }
  }

  // 2. Gợi ý sản phẩm thật từ DB (hỗ trợ dịch từ khóa Việt -> Anh để khớp tên SP)
  let matchedProducts = [];
  const catalogQuery = _toCatalogSearchQuery(query) || query;
  try {
    if (_suggestAbort) _suggestAbort.abort();
    _suggestAbort = new AbortController();
    const res = await fetch(`${CONFIG.API_V1_URL}/products?q=${encodeURIComponent(catalogQuery)}&limit=5`, {
      signal: _suggestAbort.signal
    });
    if (res.ok) {
      const data = await res.json();
      matchedProducts = data.items || [];
    }
  } catch (err) {
    if (err.name === "AbortError") return;
  }

  if (!topKeywords.length && !matchedProducts.length) {
    hideSearchSuggestions();
    return;
  }

  let html = "";
  if (topKeywords.length) {
    html += topKeywords.map(item => `
      <button type="button" class="ss-keyword-item" data-keyword="${orderHistoryEscape(item.text)}" onclick="selectSearchSuggestion('${orderHistoryEscape(item.text).replace(/'/g, "\\'")}')">
        <svg class="ss-keyword-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <span class="ss-keyword-text">${_formatGoogleSuggestionHtml(item.text, query)}</span>
        ${item.note ? `<span class="ss-keyword-sub">${orderHistoryEscape(item.note)}</span>` : ""}
      </button>
    `).join("");
  }

  if (matchedProducts.length) {
    html += `<div class="ss-section-label">Sản phẩm liên quan</div>`;
    html += matchedProducts.map(p => {
      const rawImg = p.images?.[0]?.image_web_url || p.images?.[0]?.image_url || p.primary_image_url || "";
      const imgUrl = rawImg ? resolveImageUrl(rawImg) : CONFIG.PLACEHOLDER_IMAGE;
      const catName = p.category?.name || p.category_name || "Thời trang";
      return `
        <button type="button" class="ss-product-item" onclick="hideSearchSuggestions(); openDetailModal('${p.id}')">
          <img src="${imgUrl}" alt="${orderHistoryEscape(p.name || '')}" onerror="this.onerror=null;this.src='${CONFIG.PLACEHOLDER_IMAGE}';">
          <div class="ss-product-info">
            <span class="ss-product-name">${orderHistoryEscape(p.name || '')}</span>
            <span class="ss-product-meta">${orderHistoryEscape(catName)}${p.color ? ` · ${orderHistoryEscape(p.color)}` : ''}</span>
          </div>
          <span class="ss-product-price">${formatProductPrice(p.price)}</span>
        </button>
      `;
    }).join("");
  }

  box.innerHTML = html;
  box.classList.remove("hidden");
  _suggestActiveIdx = -1;
}

function setupSearchInput() {
  const input = $("main-search-input");
  if (!input) return;

  input.addEventListener("input", () => {
    clearTimeout(_suggestTimer);
    const val = input.value;
    if (!val.trim()) {
      hideSearchSuggestions();
      return;
    }
    _suggestTimer = setTimeout(() => updateSearchSuggestions(val), 180);
  });

  input.addEventListener("focus", () => {
    if (input.value.trim()) {
      updateSearchSuggestions(input.value);
    }
  });

  input.onkeydown = function (e) {
    if (e.isComposing || e.keyCode === 229) return;

    const box = $("search-suggestions");
    const items = box && !box.classList.contains("hidden")
      ? [...box.querySelectorAll(".ss-keyword-item, .ss-product-item")]
      : [];

    if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      _suggestActiveIdx = (_suggestActiveIdx + 1) % items.length;
      items.forEach((el, idx) => el.classList.toggle("active", idx === _suggestActiveIdx));
      return;
    }
    if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      _suggestActiveIdx = (_suggestActiveIdx - 1 + items.length) % items.length;
      items.forEach((el, idx) => el.classList.toggle("active", idx === _suggestActiveIdx));
      return;
    }
    if (e.key === "Escape") {
      hideSearchSuggestions();
      return;
    }
    if (e.key === "Enter" || e.keyCode === 13 || e.which === 13) {
      e.preventDefault();
      if (_suggestActiveIdx >= 0 && items[_suggestActiveIdx]) {
        items[_suggestActiveIdx].click();
      } else {
        hideSearchSuggestions();
        executeSearch();
      }
    }
  };

  document.addEventListener("click", (ev) => {
    const searchBar = input.closest(".search-bar");
    if (searchBar && !searchBar.contains(ev.target)) {
      hideSearchSuggestions();
    }
  });
}



function handleSearchKeyDown(event) {

  if (event.isComposing || event.keyCode === 229) {

    return;

  }

  if (event.key === "Enter" || event.keyCode === 13 || event.which === 13) {

    event.preventDefault();

    executeSearch();

  }

}



function executeSearch() {
  hideSearchSuggestions();
  const input = $("main-search-input");
  const val = input ? input.value : "";
  handleSearch(val);
  scrollToResults();
}



function scrollToResults() {

  const catalogEl = document.querySelector(".catalog");

  if (catalogEl) {

    catalogEl.scrollIntoView({ behavior: "smooth", block: "start" });

  }

}



function handleSearch(val) {

  appState.q = (val || "").trim();

  const input = $("main-search-input");

  if (input && input.value !== appState.q) {

    input.value = appState.q;

  }

  updateFilterIndicator();

  // Luôn reset kết quả AI cũ để tìm kiếm từ khóa mới
  clearAiSearch(false);

  loadProducts(true);

}



function filterCategory(tab) {

  appState.categoryTab = tab;

  clearAiSearch(false);



  if (tab === "all") {

    appState.categoryId = null;

  } else if (tab === "ao") {

    // Ưu tiên root category "Clothing", nếu không có thì tìm theo từ khóa

    const found = appState.categories.find(c => c.name.toLowerCase() === "clothing" && !c.parent_id)

      || appState.categories.find(c => /áo|shirt|hoodie|jacket|clothing|apparel/i.test(c.name));

    appState.categoryId = found ? found.id : null;

  } else if (tab === "giay") {

    // Ưu tiên root category "Shoes", nếu không có thì tìm theo từ khóa

    const found = appState.categories.find(c => c.name.toLowerCase() === "shoes" && !c.parent_id)

      || appState.categories.find(c => /giày|giay|shoe|sneaker/i.test(c.name));

    appState.categoryId = found ? found.id : null;

  }



  updateFilterIndicator();

  loadProducts(true);

}



function onGenderFilterChange(gender) {

  appState.gender = gender;

  if (appState.activeMode === 'ai' && appState.rawAiResults && appState.rawAiResults.length > 0) {
    applyAiFilters();
    return;
  }
  clearAiSearch(false);

  updateFilterIndicator();

  loadProducts(true);

}



function toggleColorFilter(color) {

  if (appState.color.toLowerCase() === color.toLowerCase()) {

    appState.color = "";

  } else {

    appState.color = color;

  }

  if (appState.activeMode === 'ai' && appState.rawAiResults && appState.rawAiResults.length > 0) {
    applyAiFilters();
    return;
  }
  clearAiSearch(false);

  renderDynamicFacets(appState.filters);

  updateFilterIndicator();

  loadProducts(true);

}



function toggleColorsExpanded() {

  appState.colorsExpanded = !appState.colorsExpanded;

  if (appState.filters) {

    renderDynamicFacets(appState.filters);

  }

}





function onPriceSliderInput(val) {

  const slider = $("price-range-input");

  const maxVal = slider ? parseInt(slider.max, 10) : 3500000;

  const currentVal = parseInt(val, 10);

  if (currentVal >= maxVal) {

    appState.minPrice = null;

    appState.maxPrice = null;

    appState.pricePreset = "all";

  } else {

    appState.minPrice = null;

    appState.maxPrice = currentVal;

    appState.pricePreset = "custom";

  }



  const display = $("price-max-display");

  if (display) display.textContent = currentVal >= maxVal ? "Tất cả" : formatProductPrice(currentVal);



  document.querySelectorAll(".price-preset-btn").forEach(b => {

    b.classList.toggle("active", b.dataset.pricePreset === (currentVal >= maxVal ? "all" : "custom"));

  });



  updateFilterIndicator();

  if (appState.activeMode === "ai" && ((appState.rawAiResults && appState.rawAiResults.length > 0) || (appState.aiResults && appState.aiResults.length > 0))) {
    applyAiFilters();
    return;
  }

  clearAiSearch(false);

  loadProducts(true);
}



function setPricePreset(preset) {

  appState.pricePreset = preset;

  document.querySelectorAll(".price-preset-btn").forEach(b => {

    b.classList.toggle("active", b.dataset.pricePreset === preset);

  });



  const slider = $("price-range-input");

  const display = $("price-max-display");



  if (preset === "all") {

    appState.minPrice = null;

    appState.maxPrice = null;

  } else if (preset === "under500") {

    appState.minPrice = null;

    appState.maxPrice = 500000;

  } else if (preset === "500-1500") {

    appState.minPrice = 500000;

    appState.maxPrice = 1500000;

  } else if (preset === "over1500") {

    appState.minPrice = 1500000;

    appState.maxPrice = null;

  }



  if (slider) {

    slider.value = appState.maxPrice != null ? appState.maxPrice : slider.max;

  }

  if (display) {

    display.textContent = appState.maxPrice != null ? formatProductPrice(appState.maxPrice) : "Tất cả";

  }



  if (appState.activeMode === 'ai' && appState.rawAiResults && appState.rawAiResults.length > 0) {
    applyAiFilters();
    return;
  }
  clearAiSearch(false);

  updateFilterIndicator();

  loadProducts(true);

}



function sortCatalog(sortVal) {
  if (sortVal === "price-desc") {
    appState.sort = "price_desc";
  } else if (sortVal === "price-asc") {
    appState.sort = "price_asc";
  } else {
    appState.sort = ""; // Mặc định (Độ phù hợp AI)
  }

  const selectEl = $("sort-select");
  if (selectEl) {
    selectEl.value = appState.sort === "price_desc" ? "price-desc" : (appState.sort === "price_asc" ? "price-asc" : "default");
  }

  // Nếu đang xem kết quả tìm kiếm AI (Semantic / Visual / Multimodal), sắp xếp ngay trên bộ kết quả
  if (appState.activeMode === "ai" && appState.rawAiResults && appState.rawAiResults.length > 0) {
    applyAiFilters();
    return;
  }

  loadProducts(true);
}



function updateFilterIndicator() {

  const ind = $("filter-indicator");

  const txt = $("filter-indicator-text");

  let parts = [];

  if (appState.q.trim()) parts.push(`Từ khóa: "${appState.q.trim()}"`);

  if (appState.categoryTab && appState.categoryTab !== "all") parts.push(`Nhóm: ${appState.categoryTab.toUpperCase()}`);

  if (appState.gender) parts.push(`Giới tính: ${appState.gender}`);

  if (appState.color) parts.push(`Màu: ${appState.color}`);

  if (appState.minPrice != null || appState.maxPrice != null) {

    parts.push(`Giá: ${formatProductPrice(appState.minPrice || 0)} - ${appState.maxPrice != null ? formatProductPrice(appState.maxPrice) : "Tất cả"}`);

  }



  if (parts.length > 0) {

    ind.classList.remove("hidden");

    txt.textContent = `Đang lọc theo: ${parts.join(" · ")}`;

  } else {

    ind.classList.add("hidden");

  }

}



function resetAll() {

  appState.q = "";

  appState.categoryId = null;

  appState.categoryTab = "all";

  appState.gender = "";

  appState.color = "";

  appState.minPrice = null;

  appState.maxPrice = null;

  appState.pricePreset = "all";

  appState.sort = "";

  appState.offset = 0;



  if ($("main-search-input")) $("main-search-input").value = "";

  if ($("sort-select")) $("sort-select").value = "default";

  if ($("gender-filter-select")) $("gender-filter-select").value = "";

  const slider = $("price-range-input");

  if (slider) slider.value = slider.max;

  if ($("price-max-display")) $("price-max-display").textContent = "Tất cả";



  document.querySelectorAll(".price-preset-btn").forEach(b => {

    b.classList.toggle("active", b.dataset.pricePreset === "all");

  });



  clearAiSearch(false);

  renderDynamicFacets(appState.filters);

  updateFilterIndicator();

  loadProducts(true);

  showToast("Đã đặt lại toàn bộ bộ lọc sản phẩm.");

}



// ==========================================================================

// 6. TÍCH HỢP TÌM KIẾM AI: VISUAL SEARCH & MULTIMODAL SEARCH (Mục 3)

// ==========================================================================



function openImageSearchModal() {
  $("modal-image-search").classList.remove("hidden");

  // Khởi tạo theo alpha mặc định do Admin cấu hình trên backend.
  const currentWeight = (appState.aiWeight != null) ? appState.aiWeight : CONFIG.AI_MULTIMODAL_ALPHA;
  const slider = document.getElementById("ai-weight-slider");
  if (slider) slider.value = currentWeight;
  onAiWeightChange(currentWeight);
}



function closeImageSearchModal() {

  $("modal-image-search").classList.add("hidden");

}



function switchAiSearchMode(mode) {

  appState.aiSearchMode = mode;

  const isMulti = mode === "multimodal";

  $("ai-tab-visual").classList.toggle("active", !isMulti);

  $("ai-tab-multimodal").classList.toggle("active", isMulti);

  $("ai-multimodal-fields").classList.toggle("hidden", !isMulti);

  updateAiSubmitButtonState();

}



function onAiWeightChange(val) {
  const w = Math.min(1, Math.max(0, parseFloat(val) || 0.5));
  appState.aiWeight = w;
  const imgPct = Math.round(w * 100);
  const txtPct = 100 - imgPct;

  const displayEl = document.getElementById("ai-weight-display");
  if (displayEl) {
    displayEl.textContent = `${imgPct}% Ảnh — ${txtPct}% Văn bản`;
  }

  const barImg = document.getElementById("weight-bar-img");
  const barTxt = document.getElementById("weight-bar-txt");
  if (barImg) barImg.style.width = `${imgPct}%`;
  if (barTxt) barTxt.style.width = `${txtPct}%`;

  // Cập nhật trạng thái active cho các nút Preset 1 chạm
  document.querySelectorAll(".btn-weight-preset").forEach(btn => {
    const btnWeight = parseFloat(btn.dataset.weight);
    btn.classList.toggle("active", Math.abs(btnWeight - w) < 0.06);
  });
}

function setAiWeightPreset(val) {
  const slider = document.getElementById("ai-weight-slider");
  if (slider) slider.value = val;
  onAiWeightChange(val);
}



function setupImageDropzone() {

  const zone = $("clean-dropzone");

  if (!zone) return;



  ["dragenter", "dragover"].forEach(ev => {

    zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("over"); });

  });

  ["dragleave", "drop"].forEach(ev => {

    zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("over"); });

  });



  zone.addEventListener("drop", e => {

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {

      handleValidatedAiFile(e.dataTransfer.files[0]);

    }

  });

}



function handleAiFileSelected(e) {

  if (e.target.files && e.target.files[0]) {

    handleValidatedAiFile(e.target.files[0]);

  }

}



/**

 * Kiểm tra định dạng và kích thước file trước khi gửi request (Mục 3.3)

 */

function handleValidatedAiFile(file) {

  if (!CONFIG.ALLOWED_IMAGE_TYPES.includes(file.type)) {

    showToast("⚠️ Định dạng ảnh không hỗ trợ. Vui lòng chọn ảnh JPEG, PNG hoặc WEBP.");

    return;

  }

  if (file.size > CONFIG.MAX_UPLOAD_BYTES) {

    showToast("⚠️ Kích thước ảnh vượt quá giới hạn 10MB.");

    return;

  }



  appState.aiSelectedFile = file;



  // Hiển thị preview

  const reader = new FileReader();

  reader.onload = ev => {

    $("ai-preview-img").src = ev.target.result;

    $("ai-preview-box").classList.remove("hidden");

    $("clean-dropzone").classList.add("hidden");

  };

  reader.readAsDataURL(file);



  updateAiSubmitButtonState();

}



function removeAiSelectedImage() {

  appState.aiSelectedFile = null;

  $("ai-file-input").value = "";

  $("ai-preview-box").classList.add("hidden");

  $("clean-dropzone").classList.remove("hidden");

  updateAiSubmitButtonState();

}



function updateAiSubmitButtonState() {

  const btn = $("ai-submit-search-btn");

  if (!btn) return;

  const hasFile = !!appState.aiSelectedFile;

  btn.disabled = !hasFile;

}



/**

 * Thực thi gọi API tìm kiếm AI thực tế lên Backend FastAPI (Mục 3.1 & 3.2)

 */

async function executeAiSearch() {

  if (!appState.aiSelectedFile) return;



  const btn = $("ai-submit-search-btn");

  const btnText = $("ai-submit-text");

  btn.disabled = true;

  btnText.innerHTML = `<span class="spinner" style="margin-right:8px; vertical-align:middle;"></span> Đang tìm sản phẩm phù hợp...`;



  const formData = new FormData();

  formData.append("image", appState.aiSelectedFile);



  try {

    let url = "";

    if (appState.aiSearchMode === "multimodal") {

      // Mục 3.2: POST /api/v1/search/multimodal?top_k=10&image_weight=0.5

      const textQuery = ($("ai-text-query").value || "").trim();

      if (!textQuery) {

        showToast("⚠️ Vui lòng nhập mô tả phong cách cho tìm kiếm đa phương thức.");

        btn.disabled = false;

        btnText.textContent = "Bắt đầu tìm kiếm AI";

        return;

      }

      formData.append("text_query", textQuery);

      // Luôn đọc từ slider UI để ưu tiên lựa chọn của người dùng
      const sliderEl = document.getElementById('ai-weight-slider');
      const activeAlpha = sliderEl ? parseFloat(sliderEl.value) : (appState.aiWeight ?? CONFIG.AI_MULTIMODAL_ALPHA);
      appState.aiWeight = activeAlpha; // Đồng bộ state với slider
      url = `${CONFIG.API_V1_URL}/search/multimodal?top_k=40&image_weight=${activeAlpha}`;

      // Đồng bộ các bộ lọc phụ đang kích hoạt (giá, màu sắc, giới tính, danh mục) lên Pre-filtering Backend
      if (appState.minPrice != null) url += `&min_price=${appState.minPrice}`;
      if (appState.maxPrice != null) url += `&max_price=${appState.maxPrice}`;
      if (appState.color) url += `&color=${encodeURIComponent(appState.color)}`;
      if (appState.gender) url += `&gender=${encodeURIComponent(appState.gender)}`;
      if (appState.categoryId) url += `&category_id=${encodeURIComponent(appState.categoryId)}`;

    } else {

      // Visual Search thuần ảnh (đồng bộ bộ lọc nếu đang chọn)
      url = `${CONFIG.API_V1_URL}/search/image?top_k=40`;
      if (appState.minPrice != null) url += `&min_price=${appState.minPrice}`;
      if (appState.maxPrice != null) url += `&max_price=${appState.maxPrice}`;
      if (appState.gender) url += `&gender=${encodeURIComponent(appState.gender)}`;
      if (appState.categoryId) url += `&category_id=${encodeURIComponent(appState.categoryId)}`;

    }



    const response = await fetch(url, {

      method: "POST",

      body: formData // Không tự đặt header Content-Type multipart/form-data

    });



    if (!response.ok) {

      const errJson = await response.json().catch(() => null);

      throw new Error(errJson?.detail || `Lỗi AI Search: ${response.status}`);

    }



    const data = await response.json();

    appState.rawAiResults = [...(data.results || [])];
    appState.aiResults = [...appState.rawAiResults];

    appState.activeMode = "ai";

    appState.aiMeta = {

      type: appState.aiSearchMode,

      query: appState.aiSearchMode === "multimodal" ? $("ai-text-query").value : "",

      weight: appState.aiWeight,

      total: appState.aiResults.length

    };



    closeImageSearchModal();



    // Hiển thị Banner trạng thái AI đang kích hoạt

    const banner = $("ai-active-banner");

    const bannerBadge = $("ai-banner-badge");

    const bannerText = $("ai-banner-text");



    if (banner) {

      banner.classList.remove("hidden");

      bannerBadge.textContent = appState.aiSearchMode === "multimodal"
        ? "Tìm theo ảnh & mô tả"
        : "Tìm bằng hình ảnh";

      bannerText.innerHTML = appState.aiSearchMode === "multimodal"
        ? `Kết quả cho: <strong>"${orderHistoryEscape(appState.aiMeta.query)}"</strong> (${appState.aiResults.length} sản phẩm phù hợp)`
        : `Tìm thấy <strong>${appState.aiResults.length} sản phẩm tương tự</strong> theo hình ảnh đã chọn`;

    }



    if (appState.minPrice != null || appState.maxPrice != null || appState.color || appState.gender || appState.sort) {
      applyAiFilters();
    } else {
      renderAiResults();
    }

    showToast(`Đã tìm thấy ${appState.aiResults.length} sản phẩm tương đồng cao nhất.`);



    const catalogEl = document.querySelector(".catalog");

    if (catalogEl) catalogEl.scrollIntoView({ behavior: "smooth", block: "start" });



  } catch (err) {

    console.error("Lỗi AI Search:", err);

    showToast(`Không thể tìm kiếm sản phẩm phù hợp: ${err.message}`);

  } finally {

    btn.disabled = false;

    btnText.textContent = "Bắt đầu tìm kiếm bằng hình ảnh";

  }

}



function clearAiSearch(reFetch = true) {

  appState.activeMode = "catalog";

  appState.aiResults = [];
  appState.rawAiResults = [];

  appState.aiMeta = null;

  const banner = $("ai-active-banner");

  if (banner) banner.classList.add("hidden");



  if (reFetch) {

    appState.q = "";

    if ($("main-search-input")) $("main-search-input").value = "";

    updateFilterIndicator();

    loadProducts(true);

    showToast("Đã quay lại danh mục sản phẩm chuẩn.");

  }

}



/**

 * Thử ảnh mẫu catalog: Tải ảnh về dạng blob và gửi API thật

 */

async function simulatePresetSearch(cat) {

  closeImageSearchModal();

  showToast("Đang tải ảnh mẫu và tìm kiếm sản phẩm...");



  const presetUrls = {

    ao: "https://images.unsplash.com/photo-1618354691373-d851c5c3a990?auto=format&fit=crop&w=600&q=80",

    quan: "https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=600&q=80",

    giay: "https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=600&q=80"

  };



  try {

    const res = await fetch(presetUrls[cat]);

    const blob = await res.blob();

    const file = new File([blob], `${cat}_sample.jpg`, { type: "image/jpeg" });

    appState.aiSelectedFile = file;

    appState.aiSearchMode = "visual";

    executeAiSearch();

  } catch (err) {

    // Fallback nếu không kết nối được Unsplash

    filterCategory(cat);

  }

}



async function findSimilarProducts(productId) {
  const known =
    appState.products.find(x => x.id === productId) ||
    (appState.aiResults || []).find(x => x.product_id === productId || x.id === productId) ||
    (typeof adminState !== "undefined" ? (adminState.products || []).find(x => x.id === productId) : null);

  const labelName = known?.name || "sản phẩm đã chọn";
  showToast(`Đang tìm sản phẩm tương tự với ${labelName}...`);

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/search/similar/${encodeURIComponent(productId)}?top_k=24`);
    if (!res.ok) throw new Error(`Lỗi tìm sản phẩm tương tự (${res.status})`);
    const data = await res.json();

    appState.rawAiResults = [...(data.results || [])];
    appState.aiResults = [...appState.rawAiResults];
    appState.activeMode = "ai";
    appState.aiSearchMode = "visual";
    appState.aiMeta = {
      type: "similar",
      query: labelName,
      total: appState.aiResults.length,
    };

    const banner = $("ai-active-banner");
    const bannerBadge = $("ai-banner-badge");
    const bannerText = $("ai-banner-text");
    if (banner) {
      banner.classList.remove("hidden");
      if (bannerBadge) bannerBadge.textContent = "Sản phẩm tương tự";
      if (bannerText) {
        bannerText.innerHTML = `Gợi ý tương tự cho: <strong>"${orderHistoryEscape(labelName)}"</strong> (${appState.aiResults.length} sản phẩm)`;
      }
    }

    renderAiResults();
    scrollToResults();
  } catch (err) {
    console.warn("findSimilarProducts error:", err);
    if (known?.category?.name) {
      filterCategory(known.category.name.toLowerCase().includes("giày") ? "giay" : "ao");
    } else {
      showToast("Không thể tải sản phẩm tương tự lúc này.", "error");
    }
  }
}



// ==========================================================================

// 7. XÁC THỰC NGƯỜI DÙNG: ĐĂNG NHẬP & ĐĂNG KÝ (Mục 5)

// ==========================================================================



function openAuthModal(defaultTab = "login") {

  switchAuthTab(defaultTab);

  $("modal-auth").classList.remove("hidden");

  $("auth-alert-error").classList.add("hidden");

}



function closeAuthModal() {

  $("modal-auth").classList.add("hidden");

}



function switchAuthTab(tab) {

  const isLogin = tab === "login";

  $("auth-tab-login").classList.toggle("active", isLogin);

  $("auth-tab-register").classList.toggle("active", !isLogin);

  $("login-form").classList.toggle("hidden", !isLogin);

  $("register-form").classList.toggle("hidden", isLogin);

  $("auth-alert-error").classList.add("hidden");

  $("auth-modal-title").textContent = isLogin ? "Đăng nhập EAST & SOUL" : "Đăng ký thành viên mới";

}



function toggleUserDropdown() {

  if (!appState.currentUser) {

    openAuthModal("login");

  } else {

    $("user-dropdown-menu").classList.toggle("hidden");

  }

}



/**

 * Khôi phục phiên đăng nhập khi tải lại trang qua GET /api/v1/auth/me (Mục 5)

 */

async function checkAuthSession() {

  if (!appState.token) {

    updateUserAuthUI(null);
    loadCartForUser(null);

    return;

  }



  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/auth/me`, {

      headers: {

        "Authorization": `Bearer ${appState.token}`

      }

    });



    if (res.ok) {

      const user = await res.json();

      appState.currentUser = user;

      updateUserAuthUI(user);
      loadCartForUser(user);

    } else {

      // Token hết hạn

      handleLogout(false);

    }

  } catch (err) {

    console.warn("Chưa thể xác thực phiên người dùng:", err.message);

  }

}



/**

 * Xử lý đăng nhập POST /api/v1/auth/login (Mục 5)

 */

async function handleLoginSubmit(e) {

  e.preventDefault();

  const email = $("login-email").value.trim();

  const password = $("login-password").value;

  const btn = $("login-submit-btn");

  const errBox = $("auth-alert-error");



  btn.disabled = true;

  btn.innerHTML = `<span class="spinner" style="margin-right:6px;"></span> Đang đăng nhập...`;

  errBox.classList.add("hidden");



  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/auth/login`, {

      method: "POST",

      headers: { "Content-Type": "application/json" },

      body: JSON.stringify({ email, password })

    });



    const data = await res.json();

    if (!res.ok) throw new Error(data.detail || "Đăng nhập thất bại");



    // Lưu token theo cơ chế đã thống nhất (localStorage)

    appState.token = data.access_token;

    appState.currentUser = data.user;

    localStorage.setItem("es_auth_token", data.access_token);



    updateUserAuthUI(data.user);
    loadCartForUser(data.user);

    closeAuthModal();

    showToast(`👋 Chào mừng trở lại, ${data.user.name}!`);

  } catch (err) {

    errBox.textContent = err.message;

    errBox.classList.remove("hidden");

  } finally {

    btn.disabled = false;

    btn.innerHTML = `<span>Đăng nhập</span>`;

  }

}



/**

 * Xử lý đăng ký POST /api/v1/auth/register (Mục 5)

 * Response trả về access token và thông tin người dùng, lưu phiên ngay không bắt đăng nhập lại.

 */

async function handleRegisterSubmit(e) {

  e.preventDefault();

  const name = $("reg-name").value.trim();

  const email = $("reg-email").value.trim();

  const password = $("reg-password").value;

  const btn = $("reg-submit-btn");

  const errBox = $("auth-alert-error");



  btn.disabled = true;

  btn.innerHTML = `<span class="spinner" style="margin-right:6px;"></span> Đang tạo tài khoản...`;

  errBox.classList.add("hidden");



  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/auth/register`, {

      method: "POST",

      headers: { "Content-Type": "application/json" },

      body: JSON.stringify({ name, email, password })

    });



    const data = await res.json();

    if (!res.ok) {
      let msg = "Đăng ký không thành công";
      if (Array.isArray(data.detail)) {
        msg = data.detail.map(d => {
          const field = d.loc ? d.loc[d.loc.length - 1] : "";
          if (field === "password" && String(d.msg).includes("8")) return "Mật khẩu phải có ít nhất 8 ký tự.";
          if (field === "email") return "Email không đúng định dạng.";
          return d.msg || "Dữ liệu không hợp lệ";
        }).join(" ");
      } else if (typeof data.detail === "string") {
        msg = data.detail;
      }
      throw new Error(msg);
    }



    // Lưu phiên ngay sau khi đăng ký thành công

    appState.token = data.access_token;

    appState.currentUser = data.user;

    localStorage.setItem("es_auth_token", data.access_token);



    updateUserAuthUI(data.user);
    loadCartForUser(data.user);

    closeAuthModal();

    showToast(`🎉 Tạo tài khoản thành công! Chào mừng ${data.user.name}.`);

  } catch (err) {

    errBox.textContent = err.message;

    errBox.classList.remove("hidden");

  } finally {

    btn.disabled = false;

    btn.innerHTML = `<span>Tạo tài khoản &amp; Đăng nhập</span>`;

  }

}



function handleLogout(showNotification = true) {

  // Dữ liệu của tài khoản hiện tại đã được lưu sau mỗi thao tác; ghi thêm
  // một lần trước khi bỏ phiên để không mất dữ liệu nếu người dùng vừa thao tác.
  saveCart();

  appState.token = null;

  appState.currentUser = null;

  localStorage.removeItem("es_auth_token");

  updateUserAuthUI(null);

  $("user-dropdown-menu").classList.add("hidden");

  const ap = document.getElementById("admin-panel");
  if (ap && !ap.classList.contains("hidden")) closeAdminPanel();

  // Không hiển thị lại giỏ của tài khoản vừa đăng xuất cho khách tiếp theo.
  loadCartForUser(null);

  if (showNotification) {
    // Quay về storefront gốc ngay cả khi logout từ Admin hoặc lịch sử giao dịch.
    window.location.assign(`${window.location.pathname}${window.location.search}`);
  }

}



function updateUserAuthUI(user) {
  // Show/hide Admin Panel button and Dropdown item based on role
  const adminBtn = document.getElementById("admin-panel-btn");
  const dropdownAdminBtn = document.getElementById("dropdown-admin-btn");
  const dropdownOrdersBtn = document.getElementById("dropdown-orders-btn");
  const isAdmin = !!(user && user.role === "ADMIN");
  if (adminBtn) adminBtn.classList.toggle("hidden", !isAdmin);
  if (dropdownAdminBtn) dropdownAdminBtn.classList.toggle("hidden", !isAdmin);
  if (dropdownOrdersBtn) dropdownOrdersBtn.classList.toggle("hidden", !user);

  const btnLabel = $("user-btn-label");

  const avatarBadge = $("user-avatar-badge");



  if (user) {

    btnLabel.textContent = user.name.split(" ").pop() || user.name;

    avatarBadge.textContent = (user.name[0] || "U").toUpperCase();

    $("user-dropdown-name").textContent = user.name;

    $("user-dropdown-email").textContent = user.email;

    $("user-dropdown-role").textContent = user.role || "USER";

  } else {

    btnLabel.textContent = "Đăng nhập";

    avatarBadge.innerHTML = `

      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>

        <circle cx="12" cy="7" r="4"></circle>

      </svg>

    `;

    $("user-dropdown-name").textContent = "Khách";

    $("user-dropdown-email").textContent = "Chưa đăng nhập";

    $("user-dropdown-role").textContent = "GUEST";

  }

}



// ==========================================================================

// 8. MODAL CHI TIẾT SẢN PHẨM & MÃ QR (Mục 1.2 & 2)

// ==========================================================================



async function openDetailModal(id) {

  // Tìm trong appState hoặc gọi GET /api/v1/products/{id}

  let p = appState.products.find(x => x.id === id);

  if (!p && appState.aiResults) {

    p = appState.aiResults.find(x => x.product_id === id);

  }

  if (!p && typeof adminState !== "undefined" && Array.isArray(adminState.products)) {

    p = adminState.products.find(x => x.id === id);

  }



  // Luôn fetch chi tiết đầy đủ từ GET /api/v1/products/{id} để có ảnh gốc độ phân giải cao

  try {

    const res = await fetch(`${CONFIG.API_V1_URL}/products/${id}`);

    if (res.ok) {

      p = await res.json();

    }

  } catch (err) {

    console.warn("Không tải được chi tiết API, dùng dữ liệu cache:", err);

  }



  if (!p) return;



  // Mục 1.2: Trang chi tiết dùng ảnh gốc độ phân giải cao (image_url)

  const primaryImg = p.images?.find(i => i.is_primary) || p.images?.[0];

  const detailImgUrl = resolveImageUrl(primaryImg?.image_url || p.primary_image_url);



  // Mục 2: Giá có thể null

  const priceDisplay = formatProductPrice(p.price);

  const qrSvg = generateCleanQrSvg(p.id.slice(0, 8).toUpperCase());



  $("detail-body").innerHTML = `

    <div class="detail-grid">

      <div class="detail-media">

        <img class="detail-main-img" src="${detailImgUrl}" alt="${p.name}" onerror="this.onerror=null; this.src='${CONFIG.PLACEHOLDER_IMAGE}';">

      </div>



      <div class="detail-content">

        <span class="detail-category">${p.category?.name || p.category_name || "Thời trang nam"} · Mã: SP-${p.id.slice(0, 8).toUpperCase()}</span>

        <h2 class="detail-title">${p.name}</h2>



        <div class="detail-rating">

          <span class="stars">★★★★★</span>

          <strong>4.8</strong>

          <span>(Đánh giá trải nghiệm thực tế)</span>

        </div>



        <div class="detail-price-box">

          <span class="detail-price">${priceDisplay}</span>

        </div>



        <p class="detail-desc">${p.description || "Chưa có mô tả chi tiết cho sản phẩm này."}</p>



        <!-- Kích thước -->

        <div class="option-label">

          <span>Kích thước:</span>

          <a href="#" onclick="showToast('Bảng size chuẩn Regular fit Việt Nam'); return false;" style="font-size:0.75rem; text-decoration:underline; color:var(--text-muted);">Bảng quy đổi</a>

        </div>

        <div class="size-selector">

          <button class="size-btn" onclick="selectDetailSize(this)">S</button>

          <button class="size-btn active" onclick="selectDetailSize(this)">M</button>

          <button class="size-btn" onclick="selectDetailSize(this)">L</button>

          <button class="size-btn" onclick="selectDetailSize(this)">XL</button>

        </div>



        <!-- Màu sắc -->

        <div class="option-label">

          <span>Màu sắc: <strong>${p.color || "Tiêu chuẩn"}</strong></span>

        </div>

        <div class="color-selector">

          <span class="color-option active" style="background:${COLOR_HEX[(p.color || '').toLowerCase()] || '#94a3b8'}" title="${p.color || 'Mặc định'}"></span>

        </div>



        <!-- Thao tác mua -->

        <div class="detail-actions">

          <button class="btn btn-primary btn-block" onclick="addToCart('${p.id}'); closeDetailModal();">

            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

              <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>

              <line x1="3" y1="6" x2="21" y2="6"></line>

              <path d="M16 10a4 4 0 0 1-8 0"></path>

            </svg>

            Thêm vào giỏ hàng

          </button>

          <button class="btn btn-ghost btn-block" onclick="findSimilarProducts('${p.id}'); closeDetailModal();">

            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>

            </svg>

            Tìm sản phẩm tương tự

          </button>

        </div>

      </div>

    </div>

  `;

  $("modal-detail").classList.remove("hidden");

}



function closeDetailModal() {

  $("modal-detail").classList.add("hidden");

}



function selectDetailSize(btn) {

  document.querySelectorAll(".size-btn").forEach(b => b.classList.remove("active"));

  btn.classList.add("active");

}



function openProductQr(id) {

  openDetailModal(id);

  setTimeout(() => {

    const el = document.querySelector(".product-qr-card");

    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });

  }, 250);

}



// ==========================================================================

// 9. GIỎ HÀNG & THANH TOÁN (Mục 2: Xử lý an toàn giá null)

// ==========================================================================



function toggleCartDrawer() {

  $("cart-drawer").classList.toggle("open");

  $("cart-backdrop").classList.toggle("hidden");

  renderCart();

}



function addToCart(id) {

  let product = appState.products.find(p => p.id === id);

  if (!product && appState.aiResults) {

    const aiItem = appState.aiResults.find(p => p.product_id === id);

    if (aiItem) {

      product = {

        id: aiItem.product_id,

        name: aiItem.name,

        price: aiItem.price,

        images: [{ image_web_url: aiItem.primary_image_url, image_url: aiItem.primary_image_url }]

      };

    }

  }

  if (!product) return;

  const maxStock = product.stock_quantity != null ? Number(product.stock_quantity) : null;
  if (maxStock !== null && maxStock <= 0) {
    showToast(`Sản phẩm "${product.name}" hiện đã hết hàng.`, "error");
    return;
  }

  const existing = appState.cart.find(c => c.product.id === id);

  if (existing) {
    if (maxStock !== null && existing.qty >= maxStock) {
      showToast(`Chỉ còn ${maxStock} sản phẩm "${product.name}" trong kho.`, "error");
      return;
    }
    existing.qty++;

  } else {

    appState.cart.push({ product, qty: 1 });

  }

  updateCartBadge();
  saveCart();

  showToast(`Đã thêm "${product.name}" vào giỏ hàng.`);

}



function updateCartQty(id, delta) {

  const item = appState.cart.find(c => c.product.id === id);

  if (!item) return;

  item.qty += delta;

  if (item.qty <= 0) {

    appState.cart = appState.cart.filter(c => c.product.id !== id);

  }

  updateCartBadge();

  renderCart();
  saveCart();

}



function removeFromCart(id) {

  appState.cart = appState.cart.filter(c => c.product.id !== id);

  updateCartBadge();

  renderCart();
  saveCart();

  showToast("Đã xóa sản phẩm khỏi giỏ.");

}



function updateCartBadge() {

  const totalCount = appState.cart.reduce((s, c) => s + c.qty, 0);

  $("cart-counter").textContent = totalCount;

  $("cart-count-sub").textContent = `${totalCount} món đồ`;

}



function renderCart() {

  const list = $("cart-items-list");

  // Mục 2: Nếu giá null hoặc undefined thì tính là 0

  const subtotal = appState.cart.reduce((s, c) => {

    const priceNum = c.product.price != null ? Number(c.product.price) : 0;

    return s + priceNum * c.qty;

  }, 0);



  // Thanh tiến độ Freeship

  const fillPct = Math.min(100, Math.round((subtotal / FREESHIP_THRESHOLD) * 100));

  $("shipping-progress-fill").style.width = `${fillPct}%`;

  if (subtotal >= FREESHIP_THRESHOLD) {

    $("shipping-progress-text").innerHTML = `🎉 Bạn đã đủ điều kiện <strong>Miễn phí vận chuyển</strong>!`;

  } else {

    const diff = FREESHIP_THRESHOLD - subtotal;

    $("shipping-progress-text").textContent = `Thêm ${formatProductPrice(diff)} để được Freeship toàn quốc!`;

  }



  if (!appState.cart.length) {

    list.innerHTML = `

      <div style="text-align:center; padding: 48px 0; color: var(--text-muted);">

        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin-bottom:12px; color:var(--text-subtle);">

          <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path>

          <line x1="3" y1="6" x2="21" y2="6"></line>

          <path d="M16 10a4 4 0 0 1-8 0"></path>

        </svg>

        <p style="font-weight:600; color:var(--ink);">Giỏ hàng đang trống</p>

        <p style="font-size:0.85rem; margin-top:4px;">Khám phá bộ sưu tập và chọn sản phẩm ưng ý.</p>

      </div>

    `;

    $("cart-subtotal-price").textContent = "0 đ";

    $("cart-discount-row").classList.add("hidden");

    $("cart-total-price").textContent = "0 đ";

    return;

  }



  list.innerHTML = appState.cart.map(c => {

    const primaryImg = c.product.images?.find(i => i.is_primary) || c.product.images?.[0];

    const imgUrl = resolveImageUrl(primaryImg?.image_web_url ?? primaryImg?.image_url);

    const priceText = formatProductPrice(c.product.price);



    return `

      <div class="cart-item">

        <img src="${imgUrl}" alt="${c.product.name}" onerror="this.onerror=null; this.src='${CONFIG.PLACEHOLDER_IMAGE}';">

        <div class="cart-item-details">

          <div class="cart-item-title">${c.product.name}</div>

          <div class="cart-item-price">${priceText}</div>

          

          <div class="cart-item-ctrls">

            <div class="qty-stepper">

              <button class="qty-btn" onclick="updateCartQty('${c.product.id}', -1)" aria-label="Giảm">&minus;</button>

              <span class="qty-val">${c.qty}</span>

              <button class="qty-btn" onclick="updateCartQty('${c.product.id}', 1)" aria-label="Tăng">&plus;</button>

            </div>

            <button class="cart-remove-btn" onclick="removeFromCart('${c.product.id}')">Xóa</button>

          </div>

        </div>

      </div>

    `;

  }).join("");



  $("cart-subtotal-price").textContent = formatProductPrice(subtotal);



  // Voucher

  let discount = 0;

  if (appState.appliedVoucher) {

    discount = Math.round((subtotal * appState.appliedVoucher.discountPercent) / 100);

    $("cart-discount-row").classList.remove("hidden");

    $("cart-discount-price").textContent = `-${formatProductPrice(discount)}`;

  } else {

    $("cart-discount-row").classList.add("hidden");

  }



  const finalTotal = Math.max(0, subtotal - discount);

  $("cart-total-price").textContent = formatProductPrice(finalTotal);

}



function applyPromoCode() {

  const input = $("promo-input");

  const code = (input.value || "").trim().toUpperCase();

  if (code === "SOUL20") {

    appState.appliedVoucher = { code: "SOUL20", discountPercent: 20 };

    $("promo-applied-tag").classList.remove("hidden");

    input.value = "";

    renderCart();
    saveCart();

    showToast("Đã áp dụng mã SOUL20: Giảm 20% đơn hàng!");

  } else if (!code) {

    showToast("Vui lòng nhập mã giảm giá.");

  } else {

    showToast(`Mã "${code}" không hợp lệ hoặc đã hết hạn.`);

  }

}



function removePromoCode() {

  appState.appliedVoucher = null;

  $("promo-applied-tag").classList.add("hidden");

  renderCart();
  saveCart();

  showToast("Đã gỡ bỏ mã giảm giá.");

}



let paymentSessionId = null;
let paymentPollInterval = null;
let paymentBroadcastChannel = null;
let paymentConfirmUrl = "";

function handleCheckout() {
  if (!appState.cart.length) {
    showToast("Giỏ hàng đang trống. Vui lòng chọn sản phẩm.");
    return;
  }
  toggleCartDrawer();
  openCheckoutModal();
}

function showCheckoutStep(stepId) {
  ["checkout-step-info", "checkout-step-qr", "checkout-step-success"].forEach(id => {
    const el = $(id);
    if (el) el.classList.toggle("hidden", id !== stepId);
  });
}

const CO_ADDRESS_CHOICES = {
  "Cần Thơ": {
    "Ninh Kiều": ["An Bình", "An Cư", "An Hòa", "An Khánh", "An Lạc", "An Nghiệp", "An Phú", "Cái Khế", "Hưng Lợi", "Tân An", "Thới Bình", "Xuân Khánh"],
    "Bình Thủy": ["An Thới", "Bình Thủy", "Bùi Hữu Nghĩa", "Long Hòa", "Long Tuyền", "Thới An Đông", "Trà An", "Trà Nóc"],
    "Cái Răng": ["Ba Láng", "Hưng Phú", "Hưng Thạnh", "Lê Bình", "Phú Thứ", "Tân Phú", "Thường Thạnh"],
    "Ô Môn": ["Châu Văn Liêm", "Long Hưng", "Phước Thới", "Thới An", "Thới Hòa", "Thới Long", "Trường Lạc"],
  },
  "Hồ Chí Minh": {
    "Quận 1": ["Bến Nghé", "Bến Thành", "Cầu Kho", "Cầu Ông Lãnh", "Cô Giang", "Đa Kao", "Nguyễn Cư Trinh", "Nguyễn Thái Bình", "Phạm Ngũ Lão", "Tân Định"],
    "Quận 3": ["Phường 1", "Phường 2", "Phường 3", "Phường 4", "Phường 5", "Phường 6", "Phường 7", "Phường 8", "Phường 9", "Phường 10", "Phường 11", "Phường 12", "Phường 13", "Phường 14"],
    "Thủ Đức": ["Bình Chiểu", "Bình Thọ", "Hiệp Bình Chánh", "Hiệp Bình Phước", "Linh Chiểu", "Linh Đông", "Linh Tây", "Linh Trung", "Linh Xuân", "Tam Bình", "Tam Phú", "Trường Thọ"],
  },
  "Hà Nội": {
    "Ba Đình": ["Cống Vị", "Điện Biên", "Đội Cấn", "Giảng Võ", "Kim Mã", "Liễu Giai", "Ngọc Hà", "Ngọc Khánh", "Nguyễn Trung Trực", "Phúc Xá", "Quán Thánh", "Thành Công", "Trúc Bạch", "Vĩnh Phúc"],
    "Cầu Giấy": ["Dịch Vọng", "Dịch Vọng Hậu", "Mai Dịch", "Nghĩa Đô", "Nghĩa Tân", "Quan Hoa", "Trung Hòa", "Yên Hòa"],
    "Hoàng Mai": ["Đại Kim", "Định Công", "Giáp Bát", "Hoàng Liệt", "Hoàng Văn Thụ", "Lĩnh Nam", "Mai Động", "Tân Mai", "Thanh Trì", "Thịnh Liệt", "Trần Phú", "Tương Mai", "Vĩnh Hưng", "Yên Sở"],
  },
  "Đà Nẵng": {
    "Hải Châu": ["Bình Hiên", "Bình Thuận", "Hòa Cường Bắc", "Hòa Cường Nam", "Hòa Thuận Đông", "Hòa Thuận Tây", "Hải Châu I", "Hải Châu II", "Nam Dương", "Phước Ninh", "Thạch Thang", "Thanh Bình", "Thuận Phước"],
    "Sơn Trà": ["An Hải Bắc", "An Hải Đông", "An Hải Tây", "Mân Thái", "Nại Hiên Đông", "Phước Mỹ", "Thọ Quang"],
  },
};

function coUpdateAddressChoices() {
  const province = $("co-province")?.value || "";
  const district = $("co-district");
  const ward = $("co-ward");
  if (!district || !ward) return;
  const districts = CO_ADDRESS_CHOICES[province] || {};
  district.disabled = !province || !Object.keys(districts).length;
  district.innerHTML = province
    ? (Object.keys(districts).length
      ? `<option value="">Chọn quận / huyện</option>${Object.keys(districts).map(n => `<option>${n}</option>`).join("")}`
      : `<option value="">Nhập ở ô địa chỉ chi tiết</option>`)
    : `<option value="">Chọn tỉnh / TP trước</option>`;
  ward.disabled = true;
  ward.innerHTML = `<option value="">Chọn quận / huyện trước</option>`;
}

function coUpdateWardChoices() {
  const province = $("co-province")?.value || "";
  const districtVal = $("co-district")?.value || "";
  const ward = $("co-ward");
  if (!ward) return;
  const wards = CO_ADDRESS_CHOICES[province]?.[districtVal] || [];
  ward.disabled = !wards.length;
  ward.innerHTML = wards.length
    ? `<option value="">Chọn phường / xã</option>${wards.map(n => `<option>${n}</option>`).join("")}`
    : `<option value="">Chọn quận / huyện trước</option>`;
}

async function openCheckoutModal() {
  stopPaymentPolling();
  paymentSessionId = null;
  paymentConfirmUrl = "";

  const form = $("checkout-info-form");
  if (form) form.reset();
  coUpdateAddressChoices();

  // Render tóm tắt đơn hàng
  let subtotal = 0;
  const summaryBox = $("co-order-summary-items");
  if (summaryBox) {
    summaryBox.innerHTML = appState.cart.map(c => {
      const unit = c.product.price != null ? Number(c.product.price) : 0;
      const lineTotal = unit * c.qty;
      subtotal += lineTotal;
      return `<div style="display:flex; justify-content:space-between; margin-bottom:4px;">
        <span>${c.product.name} <strong>x${c.qty}</strong></span>
        <span>${formatProductPrice(lineTotal)}</span>
      </div>`;
    }).join("");
  }

  const voucher = appState.appliedVoucher;
  const discountRate = voucher ? Number(voucher.discount || 0) : 0;
  const discountAmount = Math.round(subtotal * discountRate);
  const finalTotal = Math.max(0, subtotal - discountAmount);

  if ($("co-summary-subtotal")) $("co-summary-subtotal").textContent = formatProductPrice(subtotal);
  const discRow = $("co-summary-discount-row");
  if (discRow) {
    if (discountAmount > 0 && voucher) {
      discRow.classList.remove("hidden");
      if ($("co-summary-discount-label")) {
        $("co-summary-discount-label").textContent = `Giảm giá (${voucher.code} -${Math.round(discountRate * 100)}%)`;
      }
      if ($("co-summary-discount")) {
        $("co-summary-discount").textContent = `-${formatProductPrice(discountAmount)}`;
      }
    } else {
      discRow.classList.add("hidden");
    }
  }
  if ($("co-summary-total")) {
    $("co-summary-total").textContent = formatProductPrice(finalTotal);
  }

  const noteEl = $("checkout-guest-note");
  if (appState.token && appState.currentUser) {
    if (noteEl) {
      noteEl.textContent = "Bạn đang đăng nhập — thông tin người mua sẽ được tự động lưu cho các lần mua sau.";
    }
    try {
      const res = await fetch(`${CONFIG.API_V1_URL}/payments/buyer-profile`, {
        headers: { "Authorization": `Bearer ${appState.token}` }
      });
      if (res.ok) {
        const prof = await res.json();
        if ($("co-buyer-name")) $("co-buyer-name").value = prof.buyer_name || "";
        if ($("co-buyer-phone")) $("co-buyer-phone").value = prof.phone || "";
        if ($("co-buyer-email")) $("co-buyer-email").value = prof.email || "";
        if ($("co-shipping-address")) $("co-shipping-address").value = prof.address || "";
      }
    } catch (e) { }
  } else {
    if (noteEl) {
      noteEl.textContent = "Bạn đang mua với tư cách Khách vãng lai (thông tin người mua không lưu vào tài khoản).";
    }
  }

  showCheckoutStep("checkout-step-info");
  $("checkout-modal").classList.remove("hidden");
}

function stopPaymentPolling() {
  if (paymentPollInterval) {
    clearInterval(paymentPollInterval);
    paymentPollInterval = null;
  }
  if (paymentBroadcastChannel) {
    try { paymentBroadcastChannel.close(); } catch (e) { }
    paymentBroadcastChannel = null;
  }
}

let sepayCheckoutState = null;

async function closeCheckoutModal() {
  const pendingInvoice = sepayCheckoutState?.invoiceNumber || null;
  stopPaymentPolling();
  paymentSessionId = null;

  const qrStep = $("checkout-step-qr");
  if (pendingInvoice && qrStep && !qrStep.classList.contains("hidden")) {
    try {
      await fetch(`${CONFIG.API_V1_URL}/payments/orders/by-invoice/${encodeURIComponent(pendingInvoice)}/cancel-pending`, { method: "POST" });
    } catch (e) { }
    showToast("Đã hủy đơn chờ thanh toán và hoàn lại tồn kho. Giỏ hàng vẫn được giữ nguyên.");
  }
  sepayCheckoutState = null;

  $("checkout-modal").classList.add("hidden");
}

async function submitCheckoutBuyerInfo(e) {
  e.preventDefault();
  const btn = $("btn-co-confirm-info");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Đang tạo đơn & chữ ký SePay...";
  }

  const street = $("co-shipping-address")?.value.trim() || "";
  const ward = $("co-ward")?.value.trim() || "";
  const district = $("co-district")?.value.trim() || "";
  const province = $("co-province")?.value.trim() || "";
  const fullAddress = [street, ward, district, province].filter(Boolean).join(", ");

  const payload = {
    buyer_name: $("co-buyer-name")?.value.trim() || "",
    buyer_phone: $("co-buyer-phone")?.value.trim() || "",
    buyer_email: $("co-buyer-email")?.value.trim() || null,
    shipping_address: fullAddress,
    note: $("co-note")?.value.trim() || null,
    voucher_code: appState.appliedVoucher ? appState.appliedVoucher.code : null,
    items: appState.cart.map(c => ({
      product_id: c.product.id,
      quantity: c.qty
    }))
  };

  try {
    const headers = { "Content-Type": "application/json" };
    if (appState.token) {
      headers["Authorization"] = `Bearer ${appState.token}`;
    }

    const orderRes = await fetch(`${CONFIG.API_V1_URL}/payments/sepay/orders`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    const orderData = await orderRes.json();
    if (!orderRes.ok) {
      throw new Error(orderData.detail || "Không thể tạo đơn hàng");
    }

    const coRes = await fetch(`${CONFIG.API_V1_URL}/payments/checkout/${encodeURIComponent(orderData.id)}`, {
      method: "POST"
    });
    const coData = await coRes.json();
    if (!coRes.ok) {
      throw new Error(coData.detail || "Không thể khởi tạo thanh toán SePay");
    }

    sepayCheckoutState = {
      orderId: coData.order_id,
      invoiceNumber: coData.invoice_number,
      actionUrl: coData.action_url,
      fields: coData.fields
    };

    $("co-qr-order-code").textContent = coData.invoice_number;
    $("co-qr-amount").textContent = formatProductPrice(orderData.total_amount);

    showCheckoutStep("checkout-step-qr");
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Xác nhận & Lấy mã QR";
    }
  }
}

function submitSepayCheckoutForm() {
  if (!sepayCheckoutState || !sepayCheckoutState.actionUrl || !sepayCheckoutState.fields) {
    showToast("Chưa có dữ liệu thanh toán SePay.", "error");
    return;
  }
  const { actionUrl, fields } = sepayCheckoutState;
  sepayCheckoutState = null; // Avoid triggering cancel-pending on unload
  const form = document.createElement("form");
  form.method = "POST";
  form.action = actionUrl;
  Object.entries(fields).forEach(([key, val]) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = key;
    input.value = String(val);
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

async function handleSepayReturnFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const sepayStatus = params.get("sepay");
  const invoice = params.get("invoice");
  if (!sepayStatus || !invoice) return;

  history.replaceState(null, "", window.location.pathname + window.location.hash);

  if (sepayStatus === "success") {
    try {
      await fetch(`${CONFIG.API_V1_URL}/payments/orders/by-invoice/${encodeURIComponent(invoice)}/sync`, {
        method: "POST"
      });
    } catch (e) { }
    appState.cart = [];
    appState.appliedVoucher = null;
    if (typeof saveCart === "function") saveCart();
    if (typeof updateCartBadge === "function") updateCartBadge();
    if (typeof renderCartDrawer === "function") renderCartDrawer();
    showToast(`Thanh toán SePay hoàn tất cho đơn #${invoice}!`);
    if (appState.token) {
      await openOrderHistoryPage();
    }
  } else {
    try {
      await fetch(`${CONFIG.API_V1_URL}/payments/orders/by-invoice/${encodeURIComponent(invoice)}/cancel-pending`, {
        method: "POST"
      });
    } catch (e) { }
    showToast(sepayStatus === "cancel" ? `Đã hủy thanh toán đơn #${invoice} và hoàn lại tồn kho.` : `Thanh toán đơn #${invoice} chưa thành công.`, "error");
  }
}

function openLocalQrPaymentPage() {
  if (!paymentSessionId) {
    showToast("Phiên thanh toán không còn hiệu lực. Vui lòng tạo lại mã QR.", "error");
    return;
  }

  // This button is clicked on the current desktop, so it must not reuse the
  // LAN URL generated for a phone QR code (which can be stale/offline).
  // Opening first then assigning location prevents Edge from leaving a blank
  // popup when it applies its popup-navigation protection.
  const currentPath = window.location.pathname;
  const folderPath = currentPath.endsWith("/")
    ? currentPath
    : currentPath.slice(0, currentPath.lastIndexOf("/") + 1);
  const url = `${window.location.origin}${folderPath}payment-confirm.html?session=${encodeURIComponent(paymentSessionId)}&api=${encodeURIComponent(CONFIG.API_BASE_URL)}`;
  const paymentWindow = window.open("about:blank", "es_payment_confirm", "width=460,height=680");
  if (!paymentWindow) {
    showToast("Trình duyệt đã chặn cửa sổ xác nhận. Hãy cho phép popup rồi thử lại.", "error");
    return;
  }
  paymentWindow.location.replace(url);
  paymentWindow.focus();
}

function handlePaymentPaidSuccess(orderCode, totalAmount) {
  stopPaymentPolling();
  paymentSessionId = null;

  // Chỉ xóa giỏ hàng SAU KHI thanh toán thành công
  appState.cart = [];
  appState.appliedVoucher = null;
  if ($("promo-applied-tag")) $("promo-applied-tag").classList.add("hidden");
  updateCartBadge();
  renderCart();
  saveCart();

  if ($("co-success-desc")) {
    $("co-success-desc").textContent = `Hóa đơn ${orderCode} (${formatProductPrice(totalAmount)}) đã thanh toán thành công và được ghi nhận vào hệ thống.`;
  }
  const histBtn = $("co-btn-view-history");
  if (histBtn) histBtn.classList.toggle("hidden", !appState.token);

  showCheckoutStep("checkout-step-success");
  showToast(`Thanh toán thành công đơn ${orderCode}!`);
}

function startPaymentPolling(sid) {
  stopPaymentPolling();

  try {
    paymentBroadcastChannel = new BroadcastChannel("es_payment_channel");
    paymentBroadcastChannel.onmessage = (ev) => {
      if (ev.data && ev.data.sessionId === sid) {
        if (ev.data.status === "paid") {
          checkPaymentStatusOnce(sid);
        } else if (ev.data.status === "cancelled") {
          stopPaymentPolling();
          paymentSessionId = null;
          $("checkout-modal").classList.add("hidden");
          showToast("Giao dịch đã bị hủy. Không có hóa đơn nào được tạo.");
        }
      }
    };
  } catch (e) { }

  paymentPollInterval = setInterval(() => {
    checkPaymentStatusOnce(sid);
  }, 1500);
}

async function checkPaymentStatusOnce(sid) {
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/status/${encodeURIComponent(sid)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.status === "paid") {
      handlePaymentPaidSuccess(data.order_code, data.total_amount);
    } else if (data.status === "cancelled") {
      stopPaymentPolling();
      paymentSessionId = null;
      $("checkout-modal").classList.add("hidden");
      showToast("Giao dịch đã bị hủy. Không có hóa đơn nào được tạo.");
    }
  } catch (e) { }
}

function orderHistoryEscape(value) {
  return String(value ?? "").replace(/[&<>'"]/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  })[char]);
}

function orderStatusLabel(status) {
  return ({
    PENDING: "Chờ thanh toán",
    PAID: "Đã thanh toán · Chờ vận chuyển",
    SHIPPING: "Đang vận chuyển",
    CANCELLED: "Đã hủy"
  })[status] || status;
}

function orderStatusClass(status) {
  return ({
    PENDING: "pending",
    PAID: "paid",
    SHIPPING: "shipping",
    CANCELLED: "cancelled"
  })[status] || "paid";
}

let orderHistoryFilter = "ALL";
function setOrderHistoryFilter(statusFilter) {
  orderHistoryFilter = statusFilter;
  document.querySelectorAll("#order-history-filters .chip").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.orderFilter === statusFilter);
  });
  loadOrderHistoryPage();
}

async function resumeSepayPayment(orderId) {
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/checkout/${encodeURIComponent(orderId)}`, {
      method: "POST"
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Không thể khởi tạo thanh toán SePay");
    sepayCheckoutState = {
      orderId: data.order_id,
      invoiceNumber: data.invoice_number,
      actionUrl: data.action_url,
      fields: data.fields
    };
    submitSepayCheckoutForm();
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, "error");
  }
}

async function syncSepayOrderStatus(invoiceNumber) {
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders/by-invoice/${encodeURIComponent(invoiceNumber)}/sync`, {
      method: "POST"
    });
    const ord = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(ord.detail || "Không thể đối soát với SePay");
    if (ord.payment_status === "PAID") {
      showToast(`Đơn #${invoiceNumber} đã xác nhận thanh toán thành công!`);
    } else {
      showToast(`Đơn #${invoiceNumber} trên SePay hiện đang ở trạng thái: ${ord.payment_status || "PENDING"}.`);
    }
    await loadOrderHistoryPage();
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, "error");
  }
}

let pendingCancellationOrderId = null;

async function openOrderHistoryPage() {
  if (!appState.token) {
    showToast("Vui lòng đăng nhập để xem lịch sử giao dịch.");
    openAuthModal("login");
    return;
  }
  const dropdown = $("user-dropdown-menu");
  if (dropdown) dropdown.classList.add("hidden");

  const storefront = $("storefront-main");
  const footer = document.querySelector("footer");
  if (storefront) storefront.classList.add("hidden");
  if (footer) footer.classList.add("hidden");
  $("order-history-page").classList.remove("hidden");
  window.location.hash = "transactions";
  await loadOrderHistoryPage();
}

function closeOrderHistoryPage() {
  $("order-history-page").classList.add("hidden");
  const storefront = $("storefront-main");
  const footer = document.querySelector("footer");
  if (storefront) storefront.classList.remove("hidden");
  if (footer) footer.classList.remove("hidden");
  if (window.location.hash === "#transactions") history.replaceState(null, "", window.location.pathname + window.location.search);
}

async function loadOrderHistoryPage() {
  const listEl = $("order-history-list");
  if (!listEl) return;

  listEl.innerHTML = `<div class="order-history-loading">Đang tải lịch sử giao dịch...</div>`;

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders/me`, {
      headers: { "Authorization": `Bearer ${appState.token}` }
    });
    if (!res.ok) throw new Error("Không thể tải lịch sử giao dịch");
    const payload = await res.json();
    const allOrders = Array.isArray(payload) ? payload : (payload.items || []);
    const orders = orderHistoryFilter === "ALL"
      ? allOrders
      : allOrders.filter(o => o.status === orderHistoryFilter);

    if (!orders.length) {
      listEl.innerHTML = `<div class="order-history-empty"><strong>Chưa có đơn hàng nào${orderHistoryFilter !== "ALL" ? " ở trạng thái này" : ""}.</strong><span>Các đơn hàng của bạn sẽ xuất hiện tại đây.</span></div>`;
      return;
    }

    listEl.innerHTML = orders.map(ord => {
      const dateStr = new Date(ord.paid_at || ord.created_at).toLocaleString("vi-VN");
      const itemsHtml = (ord.items || []).map(it => `
        <div class="order-history-item">
          <img src="${resolveImageUrl(it.product_image_url)}" alt="${orderHistoryEscape(it.product_name)}" onerror="this.onerror=null;this.src='${CONFIG.PLACEHOLDER_IMAGE}'">
          <div class="order-history-item-info">
            <strong>${orderHistoryEscape(it.product_name)}</strong>
            <span>${formatProductPrice(it.unit_price)} · Số lượng x${it.quantity}</span>
          </div>
          <strong class="order-history-item-total">${formatProductPrice(it.line_total)}</strong>
        </div>
      `).join("");

      const canCancel = ord.status === "PENDING" || ord.status === "PAID";
      const canPayNow = ord.status === "PENDING";

      return `
        <article class="order-history-card">
          <div class="order-history-card-head">
            <div>
              <strong>#${orderHistoryEscape(ord.order_code)}</strong>
              <span>${dateStr} · Thanh toán: ${orderHistoryEscape(ord.payment_status || ord.status)}</span>
            </div>
            <span class="order-status ${orderStatusClass(ord.status)}">${orderStatusLabel(ord.status)}</span>
          </div>
          <div class="order-history-recipient">
            Người nhận: <strong>${orderHistoryEscape(ord.buyer_name)}</strong> · ${orderHistoryEscape(ord.buyer_phone)}<br>${orderHistoryEscape(ord.shipping_address)}
          </div>
          <div class="order-history-items">${itemsHtml}</div>
          <div class="order-history-total">
            <span>Tổng thanh toán</span>
            <span>${formatProductPrice(ord.total_amount)}</span>
          </div>
          <div class="order-history-actions">
            ${canPayNow ? `<button class="btn btn-primary" onclick="resumeSepayPayment('${ord.id}')">Thanh toán ngay (SePay)</button><button class="btn btn-outline" onclick="syncSepayOrderStatus('${orderHistoryEscape(ord.invoice_number || ord.order_code)}')">Kiểm tra thanh toán</button>` : ""}
            ${canCancel ? `<button class="btn btn-outline order-cancel-btn" onclick="openCancelOrderModal('${ord.id}')">Hủy đơn hàng</button><span>Đơn chỉ có thể hủy khi chưa vào trạng thái vận chuyển.</span>` : `<span>${ord.status === "SHIPPING" ? "Đơn đã bàn giao vận chuyển nên không thể hủy." : `Đơn đã hủy. Lý do: ${orderHistoryEscape(ord.cancel_reason || 'Không có ghi chú')}`}</span>`}
          </div>
        </article>
      `;
    }).join("");
  } catch (err) {
    listEl.innerHTML = `<div class="order-history-empty error">${orderHistoryEscape(err.message)}</div>`;
  }
}

function openCancelOrderModal(orderId) {
  pendingCancellationOrderId = orderId;
  $("cancel-order-reason").value = "";
  $("cancel-order-other-reason").value = "";
  $("cancel-order-modal").classList.remove("hidden");
}

function closeCancelOrderModal() {
  pendingCancellationOrderId = null;
  $("cancel-order-modal").classList.add("hidden");
}

async function submitCancelOrder(event) {
  event.preventDefault();
  if (!pendingCancellationOrderId) return;
  const selectedReason = $("cancel-order-reason").value.trim();
  const otherReason = $("cancel-order-other-reason").value.trim();
  const reason = selectedReason === "Lý do khác" ? otherReason : [selectedReason, otherReason].filter(Boolean).join(" — ");
  if (reason.length < 3) {
    showToast("Vui lòng chọn hoặc nhập lý do hủy đơn.", "error");
    return;
  }
  const submitButton = document.querySelector(".order-cancel-confirm-btn");
  if (submitButton) submitButton.disabled = true;
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders/${encodeURIComponent(pendingCancellationOrderId)}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${appState.token}` },
      body: JSON.stringify({ reason })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Không thể hủy đơn hàng.");
    showToast("Đã hủy đơn hàng.");
    closeCancelOrderModal();
    await loadOrderHistoryPage();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}



// ==========================================================================

// 10. CHỤP ẢNH TỪ ĐIỆN THOẠI & QUÉT QR CODE

// ==========================================================================



let phoneSessionId = null;

let phonePollInterval = null;

let broadcastChannel = null;



function openQrScanModal() {

  $("modal-qr-scan").classList.remove("hidden");

  switchQrMode("phone");

}



function closeQrScanModal() {

  stopPhoneSession();

  $("modal-qr-scan").classList.add("hidden");

}



function switchQrMode(mode) {

  const isPhone = mode === "phone";

  const isUpload = mode === "upload";



  const tabPhone = $("qr-tab-phone");

  const tabUpload = $("qr-tab-upload");

  if (tabPhone) tabPhone.classList.toggle("active", isPhone);

  if (tabUpload) tabUpload.classList.toggle("active", isUpload);



  const phoneView = $("qr-phone-view");

  const uploadView = $("qr-upload-view");

  if (phoneView) phoneView.classList.toggle("hidden", !isPhone);

  if (uploadView) uploadView.classList.toggle("hidden", !isUpload);



  if (isPhone) startPhoneSession();

  else stopPhoneSession();

}



function getLanIp() {

  const saved = localStorage.getItem("es_wifi_lan_ip");

  if (saved && saved.trim()) return saved.trim();

  const cur = window.location.hostname;

  if (cur && cur !== "localhost" && cur !== "127.0.0.1") return cur;

  return "10.13.145.198"; // IP Wi-Fi máy tính hiện tại

}



function updateLanIp(val) {

  if (!val || !val.trim()) return;

  const clean = val.trim();

  localStorage.setItem("es_wifi_lan_ip", clean);

  showToast(`Đã lưu IP Wi-Fi: ${clean}`);

  startPhoneSession();

}



function copyMobileUrl() {

  const lanIp = getLanIp();

  const port = window.location.port ? `:${window.location.port}` : ":3000";

  const path = window.location.pathname.replace("index.html", "");

  const backendParam = encodeURIComponent(`http://${lanIp}:8000`);

  const url = `http://${lanIp}${port}${path}mobile-camera.html?session=${phoneSessionId}&backend=${backendParam}&v=3`;



  if (navigator.clipboard && navigator.clipboard.writeText) {

    navigator.clipboard.writeText(url).then(() => {

      showToast("📋 Đã sao chép link camera! Bạn có thể dán vào Zalo/trình duyệt.");

    }).catch(() => {

      prompt("Sao chép link này và dán vào trình duyệt điện thoại:", url);

    });

  } else {

    prompt("Sao chép link này và dán vào trình duyệt điện thoại:", url);

  }

}





function startPhoneSession() {

  stopPhoneSession();

  phoneSessionId = Math.random().toString(36).slice(2, 10).toUpperCase();



  const idEl = $("session-id-display");

  if (idEl) idEl.textContent = `Session: ${phoneSessionId}`;



  const lanIp = getLanIp();

  const ipInput = $("wifi-ip-input");

  if (ipInput) ipInput.value = lanIp;



  // Xây dựng URL ngắn gọn để mã QR to, rõ, điện thoại quét bắt nét cực nhanh

  const port = window.location.port ? `:${window.location.port}` : ":3000";

  const mobileHost = `http://${lanIp}${port}`;

  const path = window.location.pathname.replace("index.html", "");

  const backendParam = encodeURIComponent(`http://${lanIp}:8000`);

  const mobileUrl = `${mobileHost}${path}mobile-camera.html?session=${phoneSessionId}&backend=${backendParam}&v=3`;



  const previewEl = $("mobile-url-preview");

  if (previewEl) previewEl.textContent = mobileUrl;



  const renderEl = $("session-qr-render");

  if (renderEl) {

    renderEl.innerHTML = "";

    if (window.QRCode) {

      new QRCode(renderEl, {

        text: mobileUrl,

        width: 160,

        height: 160,

        colorDark: "#0f172a",

        colorLight: "#ffffff",

        correctLevel: QRCode.CorrectLevel.M

      });

    } else {

      renderEl.innerHTML = generateCleanQrSvg(mobileUrl);

    }

  }





  const waiting = $("qr-phone-waiting");

  const received = $("qr-phone-received");

  if (waiting) waiting.classList.remove("hidden");

  if (received) received.classList.add("hidden");



  // Đăng ký session trên backend relay

  fetch(`${CONFIG.API_V1_URL}/camera/session`, {

    method: "POST",

    headers: { "Content-Type": "application/json" },

    body: JSON.stringify({ session_id: phoneSessionId })

  }).catch(() => { });



  listenForPhonePhoto();

}



function stopPhoneSession() {

  if (phonePollInterval) { clearInterval(phonePollInterval); phonePollInterval = null; }

  if (broadcastChannel) { try { broadcastChannel.close(); } catch (e) { } broadcastChannel = null; }

}



function listenForPhonePhoto() {

  if (window.BroadcastChannel) {

    try {

      broadcastChannel = new BroadcastChannel("es_camera_sync");

      broadcastChannel.onmessage = ev => {

        if (ev.data && ev.data.sessionId === phoneSessionId && ev.data.image) {

          onPhotoReceived(ev.data);

        }

      };

    } catch (e) { }

  }



  phonePollInterval = setInterval(async () => {

    // 1. Kiểm tra Backend Relay (hoạt động đa thiết bị qua mạng LAN Wi-Fi)

    try {

      const res = await fetch(`${CONFIG.API_V1_URL}/camera/status/${phoneSessionId}?consume=true`);

      if (res.ok) {

        const data = await res.json();

        if (data.status === "ready" && data.image) {

          onPhotoReceived(data);

          return;

        }

      }

    } catch (err) { }



    // 2. Kiểm tra LocalStorage dự phòng (cho test cùng máy tính)

    try {

      const raw = localStorage.getItem("es_mobile_latest_event");

      if (raw) {

        const ev = JSON.parse(raw);

        if (ev.sessionId === phoneSessionId && ev.image) {

          onPhotoReceived(ev);

        }

      }

    } catch (e) { }

  }, 1000);

}





function onPhotoReceived(data) {

  stopPhoneSession();

  const waiting = $("qr-phone-waiting");

  const received = $("qr-phone-received");

  if (waiting) waiting.classList.add("hidden");

  if (received) received.classList.remove("hidden");



  const preview = $("received-phone-img") || $("qr-phone-photo-preview");

  if (preview) {

    preview.src = data.image;

    preview.style.display = "block";

  }





  appState.phoneCapturedDataUrl = data.image;

  showToast("Đã nhận ảnh từ điện thoại!");

}



function applyPhotoSearch() {

  closeQrScanModal();

  if (!appState.phoneCapturedDataUrl) return;



  // Chuyển DataURL thành Blob File để gọi endpoint AI Search thật

  fetch(appState.phoneCapturedDataUrl)

    .then(res => res.blob())

    .then(blob => {

      const file = new File([blob], "camera_capture.jpg", { type: "image/jpeg" });

      appState.aiSelectedFile = file;

      appState.aiSearchMode = "visual";

      executeAiSearch();

    })

    .catch(() => {

      filterCategory("ao");

    });

}



function resetPhoneSession() {

  startPhoneSession();

}



function openMobileCameraLocal() {

  const url = `mobile-camera.html?session=${phoneSessionId}`;

  window.open(url, "_blank", "width=420,height=750");

}



function setupQrDropzone() {

  const zone = $("qr-dropzone");

  if (!zone) return;

  ["dragenter", "dragover"].forEach(ev => {

    zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add("over"); });

  });

  ["dragleave", "drop"].forEach(ev => {

    zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove("over"); });

  });

  zone.addEventListener("drop", ev => {

    if (ev.dataTransfer.files[0]) handleQrFileUpload(ev.dataTransfer.files[0]);

  });

}



function handleQrFileSelected(e) {

  if (e.target.files[0]) handleQrFileUpload(e.target.files[0]);

}



function handleQrFileUpload(file) {

  closeQrScanModal();

  handleValidatedAiFile(file);

  executeAiSearch();

}



function simulateQrScan(code) {

  closeQrScanModal();

  if (code.includes("SOUL20")) {

    appState.appliedVoucher = { code: "SOUL20", discountPercent: 20 };

    $("promo-applied-tag").classList.remove("hidden");

    renderCart();
    saveCart();

    toggleCartDrawer();

    showToast("🎉 Quét QR thành công! Đã áp dụng Voucher giảm 20% (SOUL20).");

  } else {

    showToast(`🔍 Quét mã: ${code}`);

    handleSearch(code);

  }

}



// Bộ tạo SVG mã QR nội bộ

function generateCleanQrSvg(code) {

  const seed = (code || "").split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);

  const size = 21;

  let rects = "";



  const drawCorner = (ox, oy) => {

    rects += `<rect x="${ox}" y="${oy}" width="7" height="7" fill="#0f172a" rx="1.2"/>`;

    rects += `<rect x="${ox + 1}" y="${oy + 1}" width="5" height="5" fill="#ffffff" rx="0.8"/>`;

    rects += `<rect x="${ox + 2}" y="${oy + 2}" width="3" height="3" fill="#0f172a" rx="0.5"/>`;

  };

  drawCorner(0, 0);

  drawCorner(14, 0);

  drawCorner(0, 14);



  for (let y = 0; y < size; y++) {

    for (let x = 0; x < size; x++) {

      if ((x < 8 && y < 8) || (x > 13 && y < 8) || (x < 8 && y > 13)) continue;

      const val = (Math.sin(seed * (x * 31 + y * 17)) * 10000) % 1;

      if (Math.abs(val) > 0.45) {

        rects += `<rect x="${x}" y="${y}" width="0.85" height="0.85" fill="#0f172a" rx="0.2"/>`;

      }

    }

  }



  return `

    <svg viewBox="-1 -1 23 23" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">

      <rect x="-1" y="-1" width="23" height="23" fill="#ffffff"/>

      ${rects}

    </svg>

  `;

}



// ==========================================================================

// 11. THÔNG BÁO TOAST

// ==========================================================================

function showToast(msg) {

  const box = $("toast-box");

  if (!box) return;

  const t = document.createElement("div");

  t.className = "toast";

  t.innerHTML = `

    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">

      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>

      <polyline points="22 4 12 14.01 9 11.01"></polyline>

    </svg>

    <span>${msg}</span>

  `;

  box.appendChild(t);

  setTimeout(() => {

    t.style.opacity = "0";

    t.style.transform = "translateY(8px)";

    t.style.transition = "all 0.3s ease-out";

    setTimeout(() => t.remove(), 300);

  }, 3200);

}


// ==========================================================================
// EAST & SOUL STUDIO - ADMIN DASHBOARD (MODERN MINIMALISM & RBAC GUARD)
// ==========================================================================

const adminState = {
  activeTab: 'overview',
  products: [],
  totalProducts: 0,
  currentPage: 1,
  pageSize: 20,
  searchQuery: '',
  filterCategory: '',
  filterGender: '',
  filterSort: 'price_asc',
  categories: [],
  debounceTimer: null,
  cachedStats: null,
};

/**
 * RBAC Guard & Mở Bảng Quản trị
 */
function openAdminPanel() {
  // 1. Kiểm tra quyền truy cập (Authorization Guard)
  if (!appState.currentUser || appState.currentUser.role !== 'ADMIN') {
    showForbiddenModal();
    return;
  }

  // 2. Chuyển đổi giao diện: Ẩn Storefront, Hiện Admin Dashboard
  const header = document.querySelector('header');
  const main = document.querySelector('main');
  const footer = document.querySelector('footer');
  if (header) header.style.display = 'none';
  if (main) main.style.display = 'none';
  if (footer) footer.style.display = 'none';

  const panel = document.getElementById('admin-panel');
  if (panel) panel.classList.remove('hidden');

  // 3. Cập nhật thông tin profile admin
  adminUpdateProfileUI();

  // 4. Mặc định mở tab Tổng quan hoặc tab hiện tại
  adminShowTab(adminState.activeTab || 'overview');
}

/**
 * Quay lại giao diện Cửa hàng (Storefront)
 */
function closeAdminPanel() {
  const panel = document.getElementById('admin-panel');
  if (panel) panel.classList.add('hidden');

  const header = document.querySelector('header');
  const main = document.querySelector('main');
  const footer = document.querySelector('footer');
  if (header) header.style.display = '';
  if (main) main.style.display = '';
  if (footer) footer.style.display = '';

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * 403 Forbidden Modal Controls
 */
function showForbiddenModal() {
  const modal = document.getElementById('admin-forbidden-modal');
  if (modal) modal.classList.remove('hidden');
}

function closeForbiddenModal() {
  const modal = document.getElementById('admin-forbidden-modal');
  if (modal) modal.classList.add('hidden');
}

/**
 * Cập nhật thông tin Admin trên Sidebar
 */
function adminUpdateProfileUI() {
  const user = appState.currentUser;
  if (!user) return;
  const nameEl = document.getElementById('admin-profile-name');
  const emailEl = document.getElementById('admin-profile-email');
  const avatarEl = document.getElementById('admin-profile-avatar');

  if (nameEl) nameEl.textContent = user.name || 'Administrator';
  if (emailEl) emailEl.textContent = user.email || 'admin@eastandsoul.com';
  if (avatarEl) avatarEl.textContent = ((user.name || 'A')[0]).toUpperCase();
}

/**
 * Chuyển đổi Tab trong Admin Dashboard
 */
function adminShowTab(tabId) {
  adminState.activeTab = tabId;

  // 1. Cập nhật Sidebar Navigation active class
  document.querySelectorAll('.admin-nav-item[data-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  // 2. Ẩn tất cả tab contents
  document.querySelectorAll('.admin-tab-content').forEach(section => {
    section.classList.add('hidden');
  });

  // 3. Hiển thị tab được chọn
  const activeSection = document.getElementById('admin-tab-' + tabId);
  if (activeSection) activeSection.classList.remove('hidden');

  // 4. Cập nhật Breadcrumbs
  const crumbEl = document.getElementById('admin-current-crumb');
  if (crumbEl) {
    const titles = {
      'overview': 'Tổng quan',
      'products': 'Quản lý Sản phẩm',
      'categories': 'Quản lý Danh mục',
      'orders': 'Quản lý đơn hàng',
      'ai-engine': 'Mô hình AI & Dữ liệu'
    };
    crumbEl.textContent = titles[tabId] || 'Tổng quan';
  }

  // 5. Nạp dữ liệu tương ứng theo tab
  if (tabId === 'overview') adminLoadOverview();
  if (tabId === 'products') {
    adminEnsureCategories().then(() => adminPopulateFilterCategoryDropdown());
    adminLoadProducts(adminState.currentPage || 1);
  }
  if (tabId === 'categories') adminLoadCategories();
  if (tabId === 'orders') adminLoadOrders();
  if (tabId === 'ai-engine') adminLoadAIEngine();
}

async function adminLoadOrders() {
  const tbody = document.getElementById('admin-orders-tbody');
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;color:#64748b;">Đang tải đơn hàng...</td></tr>`;
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders?limit=100`, {
      headers: { 'Authorization': `Bearer ${appState.token}` }
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.detail || 'Không thể tải đơn hàng');
    adminState.orders = payload.items || [];
    adminRenderFilteredOrders();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;color:#dc2626;">${orderHistoryEscape(err.message)}</td></tr>`;
  }
}

function adminSelectOrderStatusFilter(status) {
  const sel = document.getElementById('admin-order-status-filter');
  if (sel) sel.value = status;
  adminRenderFilteredOrders();
}

function adminRenderFilteredOrders() {
  const tbody = document.getElementById('admin-orders-tbody');
  if (!tbody) return;

  const allOrders = adminState.orders || [];
  const statusFilter = document.getElementById('admin-order-status-filter')?.value || 'ALL';
  const query = (document.getElementById('admin-order-search')?.value || '').trim().toLowerCase();

  // Render summary cards
  const summaryEl = document.getElementById('admin-order-summary');
  if (summaryEl) {
    const countBy = st => allOrders.filter(o => o.status === st).length;
    const paidRevenue = allOrders
      .filter(o => o.status === 'PAID' || o.status === 'SHIPPING')
      .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

    const cards = [
      { key: 'ALL', label: 'Tất cả đơn', count: allOrders.length, sub: `Thu: ${formatProductPrice(paidRevenue)}` },
      { key: 'PENDING', label: 'Chờ thanh toán', count: countBy('PENDING'), sub: 'Chưa nhận chuyển khoản' },
      { key: 'PAID', label: 'Đã thanh toán', count: countBy('PAID'), sub: 'Sẵn sàng giao hàng' },
      { key: 'SHIPPING', label: 'Đang vận chuyển', count: countBy('SHIPPING'), sub: 'Đã bàn giao ĐVVC' },
      { key: 'CANCELLED', label: 'Đã hủy', count: countBy('CANCELLED'), sub: 'Đã hoàn tồn kho' },
    ];
    summaryEl.innerHTML = cards.map(c => `
      <button type="button" class="admin-order-summary-card ${statusFilter === c.key ? 'active' : ''}" onclick="adminSelectOrderStatusFilter('${c.key}')">
        <small>${c.label}</small>
        <strong>${c.count.toLocaleString('vi-VN')}</strong>
        <span>${c.sub}</span>
      </button>
    `).join('');
  }

  const orders = allOrders.filter(o => {
    if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
    if (!query) return true;
    const hay = [
      o.order_code,
      o.buyer_name,
      o.buyer_phone,
      o.buyer_email,
      o.shipping_address,
      o.invoice_number,
      o.sepay_transaction_id,
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(query);
  });

  if (!orders.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;color:#64748b;">Không có đơn hàng phù hợp với bộ lọc hiện tại.</td></tr>`;
    return;
  }

  const paymentMethodLabel = m => {
    const map = { SEPAY_QR: 'SePay VietQR', COD: 'Thanh toán khi nhận hàng' };
    return map[m] || m || 'SePay QR';
  };
  const paymentStatusLabel = s => {
    const map = { PAID: 'Đã thanh toán', PENDING: 'Chờ thanh toán', CANCELLED: 'Đã hủy', REFUNDED: 'Đã hoàn tiền' };
    return map[s] || s || 'PENDING';
  };

  tbody.innerHTML = orders.map(order => {
    const itemsHtml = (order.items || []).map(item => `
      <div class="order-item-line">
        <strong>${orderHistoryEscape(item.product_name)}</strong><br>
        <span style="font-size:11.5px;color:#64748b;">${item.quantity} × ${formatProductPrice(item.unit_price)} = <strong>${formatProductPrice(item.line_total)}</strong></span>
      </div>
    `).join('');

    const totalQty = (order.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
    const hasDiscount = Number(order.discount_amount || 0) > 0;
    const createdStr = order.created_at ? new Date(order.created_at).toLocaleString('vi-VN') : '—';
    const paidStr = order.paid_at ? new Date(order.paid_at).toLocaleString('vi-VN') : '';

    const canShip = order.status === 'PAID';
    const canAdminCancel = order.status === 'PENDING' || order.status === 'PAID';

    return `<tr>
      <td>
        <strong>#${orderHistoryEscape(order.order_code)}</strong><br>
        <span style="font-size:11px;color:#64748b;">Tạo: ${createdStr}</span>
        ${paidStr ? `<br><span style="font-size:11px;color:#059669;">TT: ${paidStr}</span>` : ''}
      </td>
      <td>
        <strong>${orderHistoryEscape(order.buyer_name)}</strong><span class="order-guest-badge">${order.is_guest ? 'Khách lẻ' : 'Thành viên'}</span><br>
        <span style="font-size:11.5px;color:#475569;">${orderHistoryEscape(order.buyer_phone)} · ${orderHistoryEscape(order.buyer_email || 'Không có email')}</span><br>
        <span style="font-size:11.5px;color:#64748b;">${orderHistoryEscape(order.shipping_address)}</span>
      </td>
      <td style="font-size:12px;min-width:210px;">${itemsHtml || '—'}</td>
      <td>
        <div class="order-pay-box">
          <span class="order-pay-total">${formatProductPrice(order.total_amount)}</span>
          ${hasDiscount ? `<span class="order-pay-meta">Tạm tính: ${formatProductPrice(order.subtotal_amount)} · Giảm: -${formatProductPrice(order.discount_amount)}${order.voucher_code ? ` (${orderHistoryEscape(order.voucher_code)})` : ''}</span>` : `<span class="order-pay-meta">${(order.items || []).length} dòng · ${totalQty} sản phẩm</span>`}
          <span class="order-pay-meta">PT: ${orderHistoryEscape(paymentMethodLabel(order.payment_method))} · <strong>${orderHistoryEscape(paymentStatusLabel(order.payment_status))}</strong></span>
          ${order.invoice_number ? `<span class="order-pay-meta">HĐ: ${orderHistoryEscape(order.invoice_number)}</span>` : ''}
          ${order.sepay_transaction_id ? `<span class="order-pay-tx">TX: ${orderHistoryEscape(order.sepay_transaction_id)}</span>` : ''}
        </div>
      </td>
      <td><span class="order-status ${orderStatusClass(order.status)}">${orderStatusLabel(order.status)}</span></td>
      <td style="font-size:12px;line-height:1.5;max-width:210px;">${order.status === 'CANCELLED' ? `<strong style="color:#b91c1c;">${orderHistoryEscape(order.cancel_reason || 'Không có ghi chú')}</strong><br><span style="color:#64748b;">${order.cancelled_at ? new Date(order.cancelled_at).toLocaleString('vi-VN') : ''}</span>` : orderHistoryEscape(order.note || '—')}</td>
      <td style="text-align:center;">
        <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
          ${canShip ? `<button class="btn-tbl-action" onclick="adminMarkOrderShipping('${order.id}')">Chuyển vận chuyển</button>` : ''}
          ${canAdminCancel ? `<button class="btn-tbl-action del" onclick="adminCancelOrder('${order.id}')">Hủy &amp; hoàn kho</button>` : ''}
          ${!canShip && !canAdminCancel ? '—' : ''}
        </div>
      </td>
    </tr>`;
  }).join('');
}

async function adminCancelOrder(orderId) {
  const reason = prompt("Nhập lý do hủy đơn (số lượng sản phẩm sẽ được hoàn lại kho):", "Hủy bởi quản trị viên");
  if (!reason || reason.trim().length < 3) return;
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders/${encodeURIComponent(orderId)}/admin-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${appState.token}` },
      body: JSON.stringify({ reason: reason.trim() })
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.detail || 'Không thể hủy đơn hàng');
    showToast("Đã hủy đơn hàng và hoàn lại tồn kho.");
    adminLoadOrders();
    adminLoadProducts(adminState.currentPage);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function adminMarkOrderShipping(orderId) {
  if (!confirm("Xác nhận đơn hàng đã được bàn giao cho đơn vị vận chuyển?")) return;
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/orders/${encodeURIComponent(orderId)}/mark-shipping`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${appState.token}` }
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.detail || 'Không thể chuyển trạng thái vận chuyển');
    showToast("Đơn hàng đã chuyển sang vận chuyển.");
    adminLoadOrders();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/**
 * ── PHÂN HỆ 1: TỔNG QUAN HỆ THỐNG ──
 */
async function adminLoadOverview() {
  try {
    const setText = (id, value) => {
      const element = document.getElementById(id);
      if (element) element.textContent = value;
    };
    const [rMetrics, rFilters, rCats] = await Promise.all([
      fetch(`${CONFIG.API_V1_URL}/products/metrics`),
      fetch(`${CONFIG.API_V1_URL}/products/filters`),
      fetch(`${CONFIG.API_V1_URL}/categories`),
    ]);

    if (rMetrics.ok) {
      const metrics = await rMetrics.json();
      const total = Number(metrics.total_products) || 0;
      const vectorized = Number(metrics.vectorized_products) || 0;
      const vectorPercent = total ? Math.round((vectorized / total) * 100) : 0;
      adminState.totalProducts = total;
      setText('stat-total-products', total);
      setText('nav-badge-products', total);
      setText('stat-vector-count', `${vectorized} / ${total}`);
      setText('ai-spec-vectors', `${vectorized} / ${total} vectors (${vectorPercent}%)`);
      setText('stat-catalog-total', `Tổng catalog: ${total} items`);
      setText('admin-quick-product-title', `Quản lý ${total} Sản phẩm`);
    }

    if (rFilters.ok) {
      const df = await rFilters.json();
      if (df.price) {
        const fmtK = v => (v >= 1000000 ? (v / 1000000).toFixed(2) + ' tr' : (v / 1000).toFixed(0) + 'k');
        const priceEl = document.getElementById('stat-price-range');
        if (priceEl) priceEl.textContent = `${fmtK(df.price.min)} – ${fmtK(df.price.max)}`;
      }
    }

    if (rCats.ok) {
      const cats = await rCats.json();
      adminState.categories = cats;
      setText('nav-badge-cats', Array.isArray(cats) ? cats.length : 0);

      const rootClothing = cats.find(category => category.name?.toLowerCase() === 'clothing' && !category.parent_id);
      const rootShoes = cats.find(category => category.name?.toLowerCase() === 'shoes' && !category.parent_id);
      const [clothingResponse, shoesResponse] = await Promise.all([
        rootClothing ? fetch(`${CONFIG.API_V1_URL}/products?category_id=${rootClothing.id}&limit=1`) : null,
        rootShoes ? fetch(`${CONFIG.API_V1_URL}/products?category_id=${rootShoes.id}&limit=1`) : null,
      ]);
      const clothingData = clothingResponse?.ok ? await clothingResponse.json() : { total: 0 };
      const shoesData = shoesResponse?.ok ? await shoesResponse.json() : { total: 0 };
      const clothing = Number(clothingData.total) || 0;
      const shoes = Number(shoesData.total) || 0;
      const total = adminState.totalProducts || clothing + shoes;
      const clothingPercent = total ? (clothing * 100 / total) : 0;
      const shoesPercent = total ? (shoes * 100 / total) : 0;
      setText('stat-clothing-count', clothing);
      setText('stat-shoes-count', shoes);
      setText('stat-clothing-percent', `${clothingPercent.toFixed(1)}% Catalog`);
      setText('stat-shoes-percent', `${shoesPercent.toFixed(1)}% Catalog`);
      setText('stat-clothing-legend', `Áo (Clothing): ${clothing} sp (${clothingPercent.toFixed(1)}%)`);
      setText('stat-shoes-legend', `Giày (Shoes): ${shoes} sp (${shoesPercent.toFixed(1)}%)`);
      const clothingBar = document.getElementById('stat-clothing-bar');
      const shoesBar = document.getElementById('stat-shoes-bar');
      if (clothingBar) clothingBar.style.width = `${clothingPercent}%`;
      if (shoesBar) shoesBar.style.width = `${shoesPercent}%`;
    }
  } catch (err) {
    console.warn('adminLoadOverview warning:', err);
  }
  adminLoadSalesStatistics();
}

async function adminLoadSalesStatistics() {
  const setText = (id, text) => {
    const element = document.getElementById(id);
    if (element) element.textContent = text;
  };
  const topList = document.getElementById('admin-top-products');
  if (topList) topList.innerHTML = '<div class="sales-empty">Đang tải sản phẩm bán chạy...</div>';
  const cancelledList = document.getElementById('admin-cancelled-orders');
  if (cancelledList) cancelledList.innerHTML = '<div class="sales-empty">Đang tải đơn đã hủy...</div>';
  const cancellationReasons = document.getElementById('admin-cancellation-reasons');
  if (cancellationReasons) cancellationReasons.innerHTML = '<div class="sales-empty">Đang tổng hợp lý do hủy...</div>';

  try {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const startInput = document.getElementById('sales-start-month');
    const endInput = document.getElementById('sales-end-month');
    if (startInput && !startInput.value) startInput.value = currentMonth;
    if (endInput && !endInput.value) endInput.value = startInput?.value || currentMonth;
    const params = new URLSearchParams({ start_month: startInput?.value || currentMonth, end_month: endInput?.value || startInput?.value || currentMonth });
    const res = await fetch(`${CONFIG.API_V1_URL}/payments/admin/statistics?${params.toString()}`, {
      headers: { 'Authorization': `Bearer ${appState.token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || 'Không thể tải thống kê bán hàng');

    const monthLabel = value => new Date(`${value}-01T00:00:00`).toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' });
    const rangeLabel = data.start_month === data.end_month ? monthLabel(data.start_month) : `${monthLabel(data.start_month)} đến ${monthLabel(data.end_month)}`;
    setText('sales-report-period', `Số liệu ${rangeLabel}. Doanh thu chỉ tính đơn đã thanh toán hoặc đang vận chuyển.`);
    setText('stat-month-orders', `${data.period_summary?.order_count ?? 0} đơn`);
    setText('stat-month-revenue', formatProductPrice(data.period_summary?.revenue ?? 0));
    setText('stat-year-orders', `${data.cancelled_orders ?? 0} đơn`);
    setText('stat-year-revenue', 'Đã đồng bộ');
    setText('stat-month-cancelled', `Khoảng: ${data.start_month} → ${data.end_month}`);

    const products = data.top_products || [];
    if (topList && !products.length) {
      topList.innerHTML = '<div class="sales-empty">Chưa có đơn hợp lệ trong tháng này.</div>';
    }
    if (topList && products.length) topList.innerHTML = products.map((product, index) => `
      <div class="sales-top-product">
        <span class="sales-rank">${index + 1}</span>
        <img src="${resolveImageUrl(product.product_image_url)}" alt="${orderHistoryEscape(product.product_name)}" onerror="this.onerror=null;this.src='${CONFIG.PLACEHOLDER_IMAGE}'">
        <div><strong>${orderHistoryEscape(product.product_name)}</strong><span>${product.quantity_sold} sản phẩm đã bán</span></div>
        <strong class="sales-product-revenue">${formatProductPrice(product.revenue)}</strong>
      </div>
    `).join('');

    if (cancellationReasons) {
      const reasons = data.cancellation_reason_distribution || [];
      cancellationReasons.innerHTML = reasons.length ? reasons.map(reason => {
        const percentage = Math.max(0, Math.min(100, Number(reason.percentage) || 0));
        return `<div class="sales-cancellation-reason">
          <strong>${orderHistoryEscape(reason.reason)}</strong>
          <div class="sales-cancellation-bar" aria-label="${percentage.toFixed(1)}%"><span style="width:${percentage}%;"></span></div>
          <span class="sales-cancellation-percent">${percentage.toFixed(1)}% · ${Number(reason.order_count) || 0} đơn</span>
        </div>`;
      }).join('') : '<div class="sales-empty">Không có dữ liệu hủy đơn trong khoảng thời gian đã chọn.</div>';
    }

    if (cancelledList) {
      const cancelledOrders = data.cancelled_order_details || [];
      cancelledList.innerHTML = cancelledOrders.length ? cancelledOrders.map(order => {
        const productsText = (order.items || []).map(item => `${orderHistoryEscape(item.product_name)} ×${item.quantity}`).join(', ');
        return `<article class="sales-cancelled-order">
          <div><strong>#${orderHistoryEscape(order.order_code)}</strong><span>${order.cancelled_at ? new Date(order.cancelled_at).toLocaleString('vi-VN') : ''}</span></div>
          <p><strong>Khách hàng:</strong> ${orderHistoryEscape(order.buyer_name)} · ${orderHistoryEscape(order.buyer_phone)}<br><strong>Nhận hàng:</strong> ${orderHistoryEscape(order.shipping_address)}<br><strong>Sản phẩm:</strong> ${productsText}<br><strong>Lý do hủy:</strong> <em>${orderHistoryEscape(order.cancel_reason || 'Không có ghi chú')}</em></p>
        </article>`;
      }).join('') : '<div class="sales-empty">Không có đơn bị hủy trong khoảng thời gian đã chọn.</div>';
    }
  } catch (err) {
    setText('sales-report-period', 'Không thể tải dữ liệu thống kê.');
    if (topList) topList.innerHTML = `<div class="sales-empty error">${orderHistoryEscape(err.message)}</div>`;
    if (cancelledList) cancelledList.innerHTML = `<div class="sales-empty error">${orderHistoryEscape(err.message)}</div>`;
    if (cancellationReasons) cancellationReasons.innerHTML = `<div class="sales-empty error">${orderHistoryEscape(err.message)}</div>`;
  }
}

/**
 * ── PHÂN HỆ 2: QUẢN LÝ SẢN PHẨM ──
 */
async function adminLoadProducts(page = 1) {
  adminState.currentPage = page;
  const offset = (page - 1) * adminState.pageSize;

  let url = `${CONFIG.API_V1_URL}/products?limit=${adminState.pageSize}&offset=${offset}&sort=${adminState.filterSort}`;
  if (adminState.searchQuery) url += `&q=${encodeURIComponent(adminState.searchQuery)}`;
  if (adminState.filterCategory) url += `&category_id=${encodeURIComponent(adminState.filterCategory)}`;
  if (adminState.filterGender) url += `&gender=${encodeURIComponent(adminState.filterGender)}`;

  const tbody = document.getElementById('admin-products-tbody');
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:32px;color:#64748b;">
      <span class="spinner" style="border-color:#0f172a;border-top-color:transparent;margin-right:8px;"></span> Đang tải dữ liệu sản phẩm...
    </td></tr>`;
  }

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Không thể tải danh sách sản phẩm');
    const data = await res.json();

    const items = data.items || data.products || [];
    adminState.totalProducts = data.total ?? items.length;
    adminState.products = items;

    adminRenderProductsTable(items);
    adminRenderPagination();
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:#ef4444;">
        Lỗi kết nối: ${err.message}
      </td></tr>`;
    }
  }
}

function adminDebounceSearch() {
  clearTimeout(adminState.debounceTimer);
  adminState.debounceTimer = setTimeout(() => {
    const input = document.getElementById('admin-search-input');
    adminState.searchQuery = (input?.value || '').trim();
    adminLoadProducts(1);
  }, 350);
}

function adminOnFilterChange() {
  const catSel = document.getElementById('admin-filter-cat');
  const genderSel = document.getElementById('admin-filter-gender');
  const sortSel = document.getElementById('admin-filter-sort');

  adminState.filterCategory = catSel?.value || '';
  adminState.filterGender = genderSel?.value || '';
  adminState.filterSort = sortSel?.value || 'price_asc';

  adminLoadProducts(1);
}

function adminResetFilters() {
  const searchInput = document.getElementById('admin-search-input');
  const catSel = document.getElementById('admin-filter-cat');
  const genderSel = document.getElementById('admin-filter-gender');
  const sortSel = document.getElementById('admin-filter-sort');

  if (searchInput) searchInput.value = '';
  if (catSel) catSel.value = '';
  if (genderSel) genderSel.value = '';
  if (sortSel) sortSel.value = 'price_asc';

  adminState.searchQuery = '';
  adminState.filterCategory = '';
  adminState.filterGender = '';
  adminState.filterSort = 'price_asc';

  adminLoadProducts(1);
}

function adminRenderProductsTable(items) {
  const tbody = document.getElementById('admin-products-tbody');
  if (!tbody) return;

  if (!items || items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:36px;color:#94a3b8;">
      Không tìm thấy sản phẩm nào phù hợp với bộ lọc hiện tại.
    </td></tr>`;
    return;
  }

  const fmtVND = v => v ? new Intl.NumberFormat('vi-VN').format(v) + ' ₫' : '—';

  tbody.innerHTML = items.map(p => {
    // 1. Ảnh sản phẩm
    const rawImg = p.images?.[0]?.image_web_url || p.images?.[0]?.image_url || p.image_url || '';
    const imgUrl = rawImg ? resolveImageUrl(rawImg) : '';
    const imgHtml = imgUrl
      ? `<img src="${imgUrl}" alt="${p.name || ''}" class="table-thumb" loading="lazy" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'42\' height=\'42\' viewBox=\'0 0 24 24\' fill=\'%23f1f5f9\'><text x=\'50%\' y=\'55%\' dominant-baseline=\'middle\' text-anchor=\'middle\' fill=\'%2394a3b8\' font-size=\'8\'>No Img</text></svg>'">`
      : `<div class="table-thumb" style="display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:10px;">No Img</div>`;

    // 2. Tên danh mục
    const catName = p.category?.name || p.category_name || p.category || '—';

    // 3. Màu sắc
    const color = p.color || '—';

    // 4. Mã SP
    const extId = p.external_id || (typeof p.id === 'string' ? p.id.substring(0, 8) : p.id) || '—';

    return `<tr>
      <td>${imgHtml}</td>
      <td><span class="table-code-badge">${extId}</span></td>
      <td>
        <div class="table-prod-name" title="${p.name || ''}">${p.name || '—'}</div>
      </td>
      <td><span class="badge-cat">${catName}</span></td>
      <td><span class="badge-gender">${p.gender || 'Unisex'}</span></td>
      <td>
        <span class="color-cell">
          <span class="color-swatch-mini" style="background:${adminGetColorCode(color)};"></span>
          <span>${color}</span>
        </span>
      </td>
      <td style="text-align:right;"><span class="price-cell">${fmtVND(p.price)}</span></td>
      <td style="text-align:center;">
        ${(() => {
        const stk = p.stock_quantity != null ? Number(p.stock_quantity) : 0;
        if (stk <= 0) return '<span class="stock-badge out" style="background:#fee2e2;color:#b91c1c;padding:4px 8px;border-radius:999px;font-size:11.5px;font-weight:600;">Hết hàng</span>';
        if (stk < 5) return `<span class="stock-badge low" style="background:#fef3c7;color:#b45309;padding:4px 8px;border-radius:999px;font-size:11.5px;font-weight:600;">Sắp hết (${stk})</span>`;
        return `<span class="stock-badge ok" style="background:#dcfce7;color:#15803d;padding:4px 8px;border-radius:999px;font-size:11.5px;font-weight:600;">Còn ${stk}</span>`;
      })()}
      </td>
      <td>
        <div class="table-actions-cell">
          <button class="btn-tbl-action" onclick="openDetailModal('${p.id}')" title="Xem chi tiết">Xem</button>
          <button class="btn-tbl-action" onclick="adminOpenEditModal('${p.id}')" title="Chỉnh sửa">Sửa</button>
          <button class="btn-tbl-action del" onclick="adminDeleteProduct('${p.id}')" title="Xóa sản phẩm">Xóa</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function adminGetColorCode(name) {
  if (!name) return '#cbd5e1';
  const c = name.toLowerCase();
  const map = {
    black: '#000000', white: '#ffffff', blue: '#2563eb', red: '#dc2626',
    green: '#16a34a', yellow: '#eab308', brown: '#78350f', grey: '#6b7280',
    gray: '#6b7280', navy: '#1e3a8a', beige: '#d4c5b9', cream: '#fef3c7',
    maroon: '#800000', pink: '#ec4899', purple: '#9333ea', orange: '#ea580c'
  };
  for (const k in map) {
    if (c.includes(k)) return map[k];
  }
  return '#94a3b8';
}

function adminRenderPagination() {
  const container = document.getElementById('admin-pagination-bar');
  if (!container) return;

  const totalPages = Math.ceil(adminState.totalProducts / adminState.pageSize) || 1;
  const startItem = (adminState.currentPage - 1) * adminState.pageSize + 1;
  const endItem = Math.min(adminState.currentPage * adminState.pageSize, adminState.totalProducts);

  let html = `<div>Hiển thị <strong>${startItem} – ${endItem}</strong> trên tổng <strong>${adminState.totalProducts}</strong> sản phẩm</div>`;
  html += `<div class="pagination-buttons">`;

  // Nút Previous
  html += `<button class="btn-page" ${adminState.currentPage <= 1 ? 'disabled' : ''} onclick="adminLoadProducts(${adminState.currentPage - 1})">Trước</button>`;

  // Nút số trang (hiển thị trang đầu, lân cận và trang cuối)
  const startP = Math.max(1, adminState.currentPage - 2);
  const endP = Math.min(totalPages, adminState.currentPage + 2);

  if (startP > 1) {
    html += `<button class="btn-page" onclick="adminLoadProducts(1)">1</button>`;
    if (startP > 2) html += `<span style="padding:0 4px;color:#94a3b8;">…</span>`;
  }

  for (let i = startP; i <= endP; i++) {
    html += `<button class="btn-page ${i === adminState.currentPage ? 'active' : ''}" onclick="adminLoadProducts(${i})">${i}</button>`;
  }

  if (endP < totalPages) {
    if (endP < totalPages - 1) html += `<span style="padding:0 4px;color:#94a3b8;">…</span>`;
    html += `<button class="btn-page" onclick="adminLoadProducts(${totalPages})">${totalPages}</button>`;
  }

  // Nút Next
  html += `<button class="btn-page" ${adminState.currentPage >= totalPages ? 'disabled' : ''} onclick="adminLoadProducts(${adminState.currentPage + 1})">Sau</button>`;
  html += `</div>`;

  container.innerHTML = html;
}

async function adminEnsureCategories(forceRefresh = false) {
  if (!forceRefresh && Array.isArray(adminState.categories) && adminState.categories.length > 0) {
    return adminState.categories;
  }
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/categories`);
    if (res.ok) {
      const cats = await res.json();
      if (Array.isArray(cats)) {
        adminState.categories = cats;
      }
    }
  } catch (err) {
    console.warn('Không tải được danh sách danh mục:', err);
  }
  return adminState.categories || [];
}

function adminPopulateFilterCategoryDropdown() {
  const sel = document.getElementById('admin-filter-cat');
  if (!sel) return;
  const cats = adminState.categories || [];
  let html = '<option value="">Tất cả danh mục</option>';
  cats.forEach(c => {
    const isSel = adminState.filterCategory === c.id ? 'selected' : '';
    html += `<option value="${c.id}" ${isSel}>${orderHistoryEscape(c.name || c.id)}</option>`;
  });
  sel.innerHTML = html;
}

/**
 * Thêm sản phẩm mới (Modal Controls & API Call)
 */
async function adminOpenAddModal() {
  const form = document.getElementById('admin-add-form');
  if (form) form.reset();

  const preview = document.getElementById('add-prod-img-preview');
  if (preview) { preview.innerHTML = ''; preview.classList.add('hidden'); }

  await adminEnsureCategories();
  // Populate Categories dropdown
  adminPopulateCategoryDropdown('add-prod-cat');

  const modal = document.getElementById('admin-add-modal');
  if (modal) modal.classList.remove('hidden');
}

function adminCloseAddModal() {
  const modal = document.getElementById('admin-add-modal');
  if (modal) modal.classList.add('hidden');
}

function adminPopulateCategoryDropdown(selectId, selectedId = null) {
  const sel = document.getElementById(selectId);
  if (!sel) return;

  const cats = adminState.categories || [];
  let html = '<option value="">-- Chọn danh mục --</option>';
  cats.forEach(c => {
    const cid = c.id || c.category_id || c;
    const cname = c.name || c.slug || c;
    const isSel = (selectedId && (selectedId === cid || selectedId === cname)) ? 'selected' : '';
    html += `<option value="${cid}" ${isSel}>${cname}</option>`;
  });
  sel.innerHTML = html;
}

function adminPreviewImgUrl(url, mode) {
  const preview = document.getElementById(mode + '-prod-img-preview');
  if (!preview) return;
  if (!url || !url.trim()) {
    preview.innerHTML = '';
    preview.classList.add('hidden');
    return;
  }
  preview.innerHTML = `
    <img src="${url}" class="img-preview-thumb" onerror="this.parentElement.classList.add('hidden')">
    <div style="font-size:11.5px;color:#475569;">Đã tải xem trước hình ảnh</div>
  `;
  preview.classList.remove('hidden');
}

async function adminHandleFileSelect(input, mode) {
  const file = input.files?.[0];
  if (!file) return;

  const urlInput = document.getElementById(mode + '-prod-img-url');
  const previewBox = document.getElementById(mode + '-prod-img-preview');

  // Hiển thị preview ngay lập tức từ DataURL
  const reader = new FileReader();
  reader.onload = function (e) {
    adminPreviewImgUrl(e.target.result, mode);
  };
  reader.readAsDataURL(file);

  // Upload file lên Backend để lấy đường dẫn an toàn /uploads/...
  try {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`${CONFIG.API_V1_URL}/products/upload-image`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${appState.token}`
      },
      body: formData
    });

    if (res.ok) {
      const data = await res.json();
      if (urlInput) urlInput.value = data.image_url;
      showToast('Đã tải ảnh lên máy chủ thành công!');
    } else {
      const errData = await res.json().catch(() => ({}));
      showToast(`Tải ảnh lên thất bại: ${errData.detail || res.status}`, 'error');
    }
  } catch (err) {
    console.warn('Upload image network error:', err);
    showToast(`Lỗi kết nối khi tải ảnh: ${err.message}`, 'error');
  }
}

async function adminSubmitAddProduct(e) {
  e.preventDefault();

  const btn = document.getElementById('btn-save-prod');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner" style="margin-right:6px;"></span> Đang lưu & tự động tạo 2 véc-tơ SigLIP 2...`;
  }

  const name = document.getElementById('add-prod-name')?.value?.trim();
  const extId = document.getElementById('add-prod-extid')?.value?.trim() || ('ES_' + Math.floor(1000 + Math.random() * 9000));
  const categoryId = document.getElementById('add-prod-cat')?.value;
  const gender = document.getElementById('add-prod-gender')?.value;
  const color = document.getElementById('add-prod-color')?.value?.trim();
  const price = parseFloat(document.getElementById('add-prod-price')?.value) || 0;
  const stockQty = Math.max(0, parseInt(document.getElementById('add-prod-stock')?.value ?? '20', 10) || 0);
  const desc = document.getElementById('add-prod-desc')?.value?.trim();
  const imgUrl = document.getElementById('add-prod-img-url')?.value?.trim();

  const payload = {
    name: name,
    external_id: extId,
    gender: gender || 'Unisex',
    color: color || null,
    price: price,
    stock_quantity: stockQty,
    description: desc || null
  };

  // Category UUID
  if (categoryId && categoryId.length >= 32) {
    payload.category_id = categoryId;
  }

  // Chuẩn hóa đúng schema backend: image_url
  if (imgUrl) {
    payload.images = [{ image_url: imgUrl, is_primary: true }];
  }

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${appState.token}`
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      let errMsg = 'Không thể tạo sản phẩm';
      if (Array.isArray(data.detail)) {
        errMsg = data.detail.map(d => `${d.loc ? d.loc.slice(-1) : ''}: ${d.msg}`).join(', ');
      } else if (typeof data.detail === 'string') {
        errMsg = data.detail;
      }
      throw new Error(errMsg);
    }

    showToast(`✨ Đã thêm sản phẩm "${name}" & tự động sinh 2 Vector AI thành công!`);
    adminCloseAddModal();

    // Reset form
    const form = document.getElementById('admin-add-form');
    if (form) form.reset();
    const prev = document.getElementById('add-prod-img-preview');
    if (prev) { prev.innerHTML = ''; prev.classList.add('hidden'); }

    // Cập nhật lại tổng số sản phẩm và bảng sản phẩm
    await adminLoadOverview();
    adminLoadProducts(1);
  } catch (err) {
    console.error('Lỗi thêm sản phẩm:', err);
    showToast(`Lỗi: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg> <span>Lưu & Tự động sinh Vector SigLIP 2</span>`;
    }
  }
}

/**
 * Chỉnh sửa sản phẩm
 */
async function adminOpenEditModal(productId) {
  const p = adminState.products.find(x => x.id === productId);
  if (!p) return;

  await adminEnsureCategories();

  const normalizedGender = ['Men', 'Women', 'Unisex'].find(
    g => g.toLowerCase() === String(p.gender || '').toLowerCase()
  ) || 'Unisex';

  document.getElementById('edit-prod-id').value = p.id;
  document.getElementById('edit-prod-name').value = p.name || '';
  document.getElementById('edit-prod-extid').value = p.external_id || '';
  document.getElementById('edit-prod-gender').value = normalizedGender;
  document.getElementById('edit-prod-color').value = p.color || '';
  document.getElementById('edit-prod-price').value = p.price ?? 0;
  document.getElementById('edit-prod-stock').value = p.stock_quantity != null ? p.stock_quantity : 0;
  document.getElementById('edit-prod-desc').value = p.description || '';

  const sub = document.getElementById('edit-modal-sub');
  if (sub) sub.textContent = `ID: ${p.id} • Mã SP: ${p.external_id || 'Chưa gán'}`;

  adminPopulateCategoryDropdown('edit-prod-cat', p.category_id || p.category?.id);

  const modal = document.getElementById('admin-edit-modal');
  if (modal) modal.classList.remove('hidden');
}

function adminCloseEditModal() {
  const modal = document.getElementById('admin-edit-modal');
  if (modal) modal.classList.add('hidden');
}

async function adminSubmitEditProduct(e) {
  e.preventDefault();
  const id = document.getElementById('edit-prod-id').value;
  const name = document.getElementById('edit-prod-name').value.trim();
  const extId = document.getElementById('edit-prod-extid').value.trim();
  const categoryId = document.getElementById('edit-prod-cat').value;
  const gender = document.getElementById('edit-prod-gender').value;
  const color = document.getElementById('edit-prod-color').value.trim();
  const price = parseFloat(document.getElementById('edit-prod-price').value) || 0;
  const stockQty = Math.max(0, parseInt(document.getElementById('edit-prod-stock').value ?? '0', 10) || 0);
  const desc = document.getElementById('edit-prod-desc').value.trim();

  const submitBtn = e.target?.querySelector('button[type="submit"]');
  const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner" style="margin-right:6px;"></span> Đang lưu...`;
  }

  const payload = {
    name: name,
    external_id: extId || null,
    gender: gender || 'Unisex',
    color: color || null,
    price: price,
    stock_quantity: stockQty,
    description: desc || null
  };
  if (categoryId && categoryId.length >= 32) payload.category_id = categoryId;

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/products/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${appState.token}`
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      let errMsg = 'Không thể cập nhật sản phẩm';
      if (Array.isArray(d.detail)) {
        errMsg = d.detail.map(item => `${item.loc ? item.loc.slice(-1) : ''}: ${item.msg}`).join(', ');
      } else if (typeof d.detail === 'string') {
        errMsg = d.detail;
      }
      throw new Error(errMsg);
    }

    showToast('Đã cập nhật sản phẩm và tái tạo vector AI SigLIP 2!');
    adminCloseEditModal();
    adminLoadProducts(adminState.currentPage);
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = originalBtnHtml;
    }
  }
}

/**
 * Xóa sản phẩm
 */
async function adminDeleteProduct(productId) {
  const p = adminState.products.find(x => x.id === productId);
  const name = p ? p.name : productId;

  if (!confirm(`Bạn có chắc chắn muốn xóa sản phẩm "${name}" khỏi cơ sở dữ liệu?`)) {
    return;
  }

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/products/${productId}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${appState.token}`
      }
    });

    if (res.ok || res.status === 204) {
      showToast(`Đã xóa sản phẩm thành công.`);
      adminLoadProducts(adminState.currentPage);
      adminLoadOverview();
    } else {
      const d = await res.json().catch(() => ({}));
      showToast(`Lỗi: ${d.detail || 'Không thể xóa sản phẩm'}`, 'error');
    }
  } catch (err) {
    showToast(`Lỗi kết nối: ${err.message}`, 'error');
  }
}

/**
 * ── PHÂN HỆ 3: QUẢN LÝ DANH MỤC ──
 */
async function adminLoadCategories() {
  const container = document.getElementById('admin-cats-grid');
  if (!container) return;

  container.innerHTML = '<div style="color:#64748b;padding:24px;">Đang tải danh mục và số lượng sản phẩm...</div>';

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/categories`);
    if (!res.ok) throw new Error('Không thể tải danh mục');
    const cats = await res.json();
    adminState.categories = cats;

    if (!cats || cats.length === 0) {
      container.innerHTML = '<div style="color:#94a3b8;padding:24px;">Chưa có danh mục nào.</div>';
      return;
    }

    const catMap = Object.fromEntries(cats.map(c => [c.id, c]));

    // Fetch product count per category in parallel
    const counts = await Promise.all(
      cats.map(async c => {
        try {
          const r = await fetch(`${CONFIG.API_V1_URL}/products?category_id=${encodeURIComponent(c.id)}&limit=1`);
          if (!r.ok) return 0;
          const d = await r.json();
          return Number(d.total) || 0;
        } catch {
          return 0;
        }
      })
    );
    const countMap = Object.fromEntries(cats.map((c, idx) => [c.id, counts[idx]]));

    // Order roots first, then their children
    const roots = cats.filter(c => !c.parent_id);
    const childrenByParent = {};
    cats.filter(c => c.parent_id).forEach(c => {
      if (!childrenByParent[c.parent_id]) childrenByParent[c.parent_id] = [];
      childrenByParent[c.parent_id].push(c);
    });
    const ordered = [];
    roots.forEach(r => {
      ordered.push(r);
      (childrenByParent[r.id] || []).forEach(ch => ordered.push(ch));
    });
    cats.forEach(c => {
      if (!ordered.includes(c)) ordered.push(c);
    });

    container.innerHTML = ordered.map(c => {
      const isParent = !c.parent_id;
      const parentName = c.parent_id ? (catMap[c.parent_id]?.name || 'Danh mục gốc') : 'Danh mục gốc (Root)';
      const prodCount = countMap[c.id] ?? 0;
      const childCount = isParent ? (childrenByParent[c.id]?.length || 0) : 0;

      return `
        <div class="cat-admin-card" style="${isParent ? 'border-left: 3px solid #0f172a;' : 'margin-left: 8px;'}">
          <div class="cat-card-header">
            <div>
              <h4 class="cat-card-title">${orderHistoryEscape(c.name || 'Unnamed')}</h4>
              <span class="cat-card-parent">${isParent ? `Danh mục gốc · ${childCount} danh mục con` : `Thuộc: ${orderHistoryEscape(parentName)}`}</span>
            </div>
            <span class="cat-card-count">${prodCount} SP</span>
          </div>
          <div class="cat-card-footer" style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn-tbl-action" onclick="adminViewCategoryProducts('${c.id}')">Xem sản phẩm</button>
            <button class="btn-tbl-action del" onclick="adminDeleteCategory('${c.id}')">Xóa</button>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    container.innerHTML = `<div style="color:#ef4444;padding:20px;">Lỗi: ${err.message}</div>`;
  }
}

async function adminViewCategoryProducts(categoryId) {
  adminState.filterCategory = categoryId;
  adminState.currentPage = 1;
  adminShowTab('products');
  await adminEnsureCategories();
  adminPopulateFilterCategoryDropdown();
  const catSel = document.getElementById('admin-filter-cat');
  if (catSel) {
    catSel.value = categoryId;
  }
}

function adminOpenAddCategoryModal() {
  const sel = document.getElementById('cat-parent-select');
  if (sel) {
    let opts = '<option value="">-- Danh mục gốc (Root) --</option>';
    (adminState.categories || []).forEach(c => {
      if (!c.parent_id) opts += `<option value="${c.id}">${c.name}</option>`;
    });
    sel.innerHTML = opts;
  }
  const modal = document.getElementById('admin-cat-modal');
  if (modal) modal.classList.remove('hidden');
}

function adminCloseCategoryModal() {
  const modal = document.getElementById('admin-cat-modal');
  if (modal) modal.classList.add('hidden');
}

async function adminSubmitAddCategory(e) {
  e.preventDefault();
  const name = document.getElementById('cat-name-input')?.value?.trim();
  const parentId = document.getElementById('cat-parent-select')?.value || null;

  if (!name) return;

  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${appState.token}`
      },
      body: JSON.stringify({ name: name, parent_id: parentId })
    });

    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || 'Lỗi tạo danh mục');

    showToast(`Đã tạo danh mục "${name}"!`);
    adminCloseCategoryModal();
    adminLoadCategories();
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, 'error');
  }
}

async function adminDeleteCategory(id) {
  if (!confirm('Xác nhận xóa danh mục này?')) return;
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/categories/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${appState.token}` }
    });
    if (res.ok || res.status === 204) {
      showToast('Đã xóa danh mục.');
      adminLoadCategories();
    } else {
      const d = await res.json().catch(() => ({}));
      showToast(`Lỗi: ${d.detail || 'Không thể xóa'}`, 'error');
    }
  } catch (err) {
    showToast('Lỗi kết nối', 'error');
  }
}

/**
 * ── PHÂN HỆ 4: AI ENGINE & THAM SỐ TÌM KIẾM ──
 */
async function loadGlobalAiSearchSettings() {
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/search/settings`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const settings = await res.json();
    CONFIG.AI_MIN_SIMILARITY = Number(settings.min_similarity);
    CONFIG.AI_MULTIMODAL_ALPHA = Number(settings.multimodal_alpha);
    appState.aiWeight = CONFIG.AI_MULTIMODAL_ALPHA;
    return settings;
  } catch (err) {
    console.warn('Không thể tải cấu hình AI chung, dùng giá trị mặc định:', err);
    return { min_similarity: CONFIG.AI_MIN_SIMILARITY, multimodal_alpha: CONFIG.AI_MULTIMODAL_ALPHA };
  }
}

async function adminLoadAIEngine() {
  const settings = await loadGlobalAiSearchSettings();
  const savedSim = Number(settings.min_similarity).toFixed(2);
  const savedAlpha = Number(settings.multimodal_alpha).toFixed(2);

  const simSlider = document.getElementById('ai-min-sim-slider');
  const alphaSlider = document.getElementById('ai-alpha-slider');

  if (simSlider) simSlider.value = savedSim;
  if (alphaSlider) alphaSlider.value = savedAlpha;

  adminUpdateSimValue(savedSim);
  adminUpdateAlphaValue(savedAlpha);
}

function adminUpdateSimValue(val) {
  const badge = document.getElementById('ai-min-sim-val');
  if (badge) badge.textContent = parseFloat(val).toFixed(2);
}

function adminUpdateAlphaValue(val) {
  const badge = document.getElementById('ai-alpha-val');
  if (badge) badge.textContent = parseFloat(val).toFixed(2);
}

async function adminSaveAISettings() {
  const sim = document.getElementById('ai-min-sim-slider')?.value || '0.70';
  const alpha = document.getElementById('ai-alpha-slider')?.value || '0.50';
  try {
    const res = await fetch(`${CONFIG.API_V1_URL}/search/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${appState.token}`
      },
      body: JSON.stringify({ min_similarity: Number(sim), multimodal_alpha: Number(alpha) })
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.detail || 'Không thể lưu cấu hình AI');
    CONFIG.AI_MIN_SIMILARITY = Number(payload.min_similarity);
    CONFIG.AI_MULTIMODAL_ALPHA = Number(payload.multimodal_alpha);
    appState.aiWeight = CONFIG.AI_MULTIMODAL_ALPHA;
    showToast(`Đã lưu cấu hình AI dùng chung: min_similarity = ${sim}, alpha = ${alpha}`);
  } catch (err) {
    showToast(`Lỗi: ${err.message}`, 'error');
  }
}

async function adminResetAISettings() {
  const simSlider = document.getElementById('ai-min-sim-slider');
  const alphaSlider = document.getElementById('ai-alpha-slider');
  if (simSlider) simSlider.value = '0.70';
  if (alphaSlider) alphaSlider.value = '0.50';

  adminUpdateSimValue('0.70');
  adminUpdateAlphaValue('0.50');
  await adminSaveAISettings();
}

async function adminPingBackend() {
  const start = performance.now();
  try {
    const res = await fetch(`${CONFIG.API_BASE_URL}/health`);
    const end = performance.now();
    const duration = Math.round(end - start);

    if (res.ok) {
      showToast(`🟢 FastAPI & DB Healthy: Phản hồi trong ${duration}ms!`);
      const latencyEl = document.getElementById('ai-spec-latency');
      if (latencyEl) latencyEl.textContent = `${duration} ms / ping`;
    } else {
      showToast(`⚠️ Server trả về mã ${res.status}`, 'error');
    }
  } catch (err) {
    showToast(`🔴 Không thể kết nối Backend: ${err.message}`, 'error');
  }
}

async function adminRunAiInspector(mode) {
  const metaEl = document.getElementById('admin-ai-inspector-meta');
  const gridEl = document.getElementById('admin-ai-inspector-results');
  if (!metaEl || !gridEl) return;

  metaEl.innerHTML = 'Đang chạy kiểm thử SigLIP 2...';
  gridEl.innerHTML = '';

  const t0 = performance.now();
  try {
    let res;
    if (mode === 'image') {
      const fileInput = document.getElementById('admin-ai-test-file');
      const file = fileInput?.files?.[0];
      if (!file) {
        metaEl.textContent = 'Vui lòng chọn một tệp ảnh để kiểm thử.';
        return;
      }
      const fd = new FormData();
      fd.append('image', file);
      res = await fetch(`${CONFIG.API_V1_URL}/search/image?top_k=8`, { method: 'POST', body: fd });
      fileInput.value = '';
    } else {
      const q = (document.getElementById('admin-ai-test-query')?.value || '').trim();
      if (!q) {
        metaEl.textContent = 'Vui lòng nhập từ khóa kiểm thử.';
        return;
      }
      res = await fetch(`${CONFIG.API_V1_URL}/search/text?q=${encodeURIComponent(q)}&top_k=8`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Lỗi HTTP ${res.status}`);

    const elapsed = Math.round(performance.now() - t0);
    const items = data.results || [];
    metaEl.innerHTML = `<strong>Model:</strong> google/siglip2-base-patch16-256 · <strong>Mode:</strong> ${mode === 'image' ? 'Image Search' : 'Semantic Text'} · <strong>Kết quả:</strong> ${items.length} sản phẩm · <strong>Thời gian:</strong> ${elapsed}ms`;

    if (!items.length) {
      gridEl.innerHTML = '<div style="color:#64748b;font-size:13px;">Không có sản phẩm nào vượt ngưỡng tương đồng hiện tại.</div>';
      return;
    }

    gridEl.innerHTML = items.map(item => {
      const pct = typeof item.score === 'number' ? (item.score * 100).toFixed(1) : '0.0';
      const imgUrl = resolveImageUrl(item.primary_image_url);
      return `
        <div class="admin-ai-inspector-card">
          <img src="${imgUrl}" alt="${orderHistoryEscape(item.name || '')}" onerror="this.onerror=null;this.src='${CONFIG.PLACEHOLDER_IMAGE}';">
          <div class="admin-ai-inspector-badges">
            <span class="admin-ai-sim-pill">Độ tương đồng: ${pct}%</span>
            <span class="admin-ai-model-pill">SigLIP 2</span>
          </div>
          <div style="font-size:13px;font-weight:700;color:#0f172a;">${orderHistoryEscape(item.name || '')}</div>
          <div style="font-size:12px;color:#64748b;">${orderHistoryEscape(item.category_name || '—')} · ${formatProductPrice(item.price)}</div>
        </div>
      `;
    }).join('');
  } catch (err) {
    metaEl.innerHTML = `<span style="color:#dc2626;">Lỗi kiểm thử: ${orderHistoryEscape(err.message)}</span>`;
  }
}

