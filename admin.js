/* SP Parfum — painel do administrador (admin.html).
   Só entra quem está logado com o e-mail do administrador. O bloqueio
   de verdade está nas regras do Firestore/Storage; aqui é a porta.
   Módulo ES: usa o mesmo app Firebase do auth.js (que carrega antes). */
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  getCountFromServer,
  serverTimestamp,
  writeBatch,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getStorage,
  ref as storageRef,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

var ADMIN_EMAIL = "patrick.pinheiro00@gmail.com";
var STATUS_OPTIONS = ["Recebido", "Em preparo", "A caminho", "Entregue", "Cancelado"];
/* O Storage (upload de fotos) só funciona depois de ligar o Blaze no
   console do Firebase — hoje ele está desligado, então as fotos vão
   comprimidas para o banco de dados (grátis). Quando o Blaze for
   ligado, mude para true e o upload volta a ir para o Storage. */
var STORAGE_ENABLED = false;

var app = null, auth = null, db = null, storage = null;
try {
  app = getApp();
  auth = getAuth(app);
  db = getFirestore(app);
  storage = getStorage(app);
} catch (e) {
  console.warn("SP Parfum: painel sem Firebase.", e);
}

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function brl(v) {
  return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function pad2(x) { return String(x).padStart(2, "0"); }
function todayKey() {
  var n = new Date();
  return n.getFullYear() + "-" + pad2(n.getMonth() + 1) + "-" + pad2(n.getDate());
}
function startOfToday() {
  var n = new Date();
  n.setHours(0, 0, 0, 0);
  return n;
}
function fmtDate(d) {
  var date = null;
  if (d && typeof d.toDate === "function") { try { date = d.toDate(); } catch (e) { date = null; } }
  if (!date && typeof d === "number") date = new Date(d);
  if (!date || isNaN(date.getTime())) return "";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " · " + date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
function isAdmin(user) {
  return !!user && String(user.email || "").toLowerCase() === ADMIN_EMAIL;
}

var gateEl, panelEl;
var ordersCache = null;   /* [{refPath, data}] mais recentes primeiro */
var productsCache = null; /* [{id, data}] por num */
var productsByCode = {};
var editingCode = null;
var editingImage = "";
var heroImage = "";
/* Valores da headline quando o administrador nunca salvou nada:
   são os mesmos que estão escritos no HTML da página inicial. */
var HERO_DEFAULTS = {
  title: "Sua nova coleção SP Parfum",
  gold: "SP Parfum",
  lead: "Menos ruído, Mais presença. Perfumes simples e sofisticados, feito para não passar despercebido.",
  btnText: "Explorar ↗",
  btnLink: "#catalogo",
  image: ""
};

/* ---------- abas ---------- */
function showTab(name) {
  ["dashboard", "orders", "products", "hero"].forEach(function (n) {
    var tab = $("admin-tab-" + n), view = $("admin-view-" + n);
    if (tab) { tab.classList.toggle("active", n === name); tab.setAttribute("aria-selected", String(n === name)); }
    if (view) view.hidden = n !== name;
  });
  if (name === "orders") loadOrders();
  if (name === "products") loadProductsAdmin();
  if (name === "hero") loadHeroAdmin();
}

/* ---------- dashboard ---------- */
async function loadDashboard() {
  if (!db) return;
  try {
    var c = await getCountFromServer(collection(db, "users"));
    $("metric-customers").textContent = String(c.data().count);
  } catch (e) { $("metric-customers").textContent = "—"; }
  try {
    var v = await getDoc(doc(db, "stats", "visits-" + todayKey()));
    $("metric-visits").textContent = String((v.exists() && v.data().count) || 0);
  } catch (e) { $("metric-visits").textContent = "—"; }
  var orders = [];
  try {
    orders = await loadOrdersData();
  } catch (e) {
    /* Sem os pedidos, as vendas e o top 10 ficam zerados; o resto do
       painel (clientes, visitas) já foi carregado acima. */
    orders = [];
  }
  var todayStart = startOfToday().getTime();
  var salesToday = orders.filter(function (o) {
    var ms = (o.data.createdAtMs != null) ? Number(o.data.createdAtMs)
      : (o.data.createdAt && o.data.createdAt.toDate ? o.data.createdAt.toDate().getTime() : 0);
    return ms >= todayStart;
  }).length;
  $("metric-sales-today").textContent = String(salesToday);
  try {
    var total = await getCountFromServer(collection(db, "orders"));
    $("metric-sales-total").textContent = String(total.data().count);
  } catch (e) {
    $("metric-sales-total").textContent = String(orders.length);
  }
  renderTop10(orders);
}
function renderTop10(orders) {
  var el = $("admin-top10");
  if (!el) return;
  var counts = {};
  orders.forEach(function (o) {
    (o.data.items || []).forEach(function (it) {
      counts[it.code] = (counts[it.code] || 0) + (Number(it.qty) || 0);
    });
  });
  var ranked = Object.keys(counts).map(function (code) {
    return { code: code, qty: counts[code] };
  }).sort(function (a, b) { return b.qty - a.qty; }).slice(0, 10);
  if (ranked.length === 0) {
    el.innerHTML = '<p class="orders-empty">Ainda não há vendas registradas.</p>';
    return;
  }
  el.innerHTML = ranked.map(function (r, i) {
    var p = productsByCode[r.code];
    var label = p && (p.name || p.brand) ? esc(p.name || "") + (p.brand ? " (" + esc(p.brand) + ")" : "") : "";
    return '<div class="top10-row"><span class="top10-pos">' + (i + 1) + 'º</span>' +
      '<span class="top10-code">' + esc(r.code) + '</span>' +
      (label ? '<span class="top10-name">' + label + '</span>' : "") +
      '<strong class="top10-qty">' + r.qty + ' vendido(s)</strong></div>';
  }).join("");
}

/* ---------- pedidos ---------- */
/* Os pedidos ficam na coleção global "orders" (uma cópia do pedido da
   conta do cliente, com o mesmo id). O painel lê essa coleção — uma
   consulta comum, sem grupo de coleção — e o cliente continua lendo
   o pedido na própria conta (users/{uid}/orders). */
async function loadOrdersData() {
  if (ordersCache) return ordersCache;
  var list = [];
  try {
    var snap = await getDocs(query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(500)));
    snap.forEach(function (d) {
      list.push({ id: d.id, data: d.data() || {} });
    });
    /* Só guarda em cache quando a leitura deu certo: se falhar, a
       próxima abertura tenta de novo em vez de mostrar "nenhum pedido"
       para sempre. */
    ordersCache = list;
  } catch (e) {
    console.warn("SP Parfum: não foi possível listar os pedidos.", e && e.code, e && e.message);
    throw e;
  }
  return list;
}
async function loadOrders() {
  var el = $("admin-orders-list");
  if (!el) return;
  var orders;
  try {
    orders = await loadOrdersData();
  } catch (e) {
    el.innerHTML = '<p class="orders-empty">Não foi possível carregar os pedidos agora (código: ' + esc(e && e.code) + '). Recarregue a página e tente novamente.</p>';
    return;
  }
  if (orders.length === 0) {
    el.innerHTML = '<p class="orders-empty">Nenhum pedido recebido ainda.</p>';
    return;
  }
  el.innerHTML = orders.map(function (o) {
    var d = o.data;
    var items = (d.items || []).map(function (it) {
      return esc(it.code) + " · " + Number(it.size) + "ml · " + Number(it.qty) + "x · " + brl(it.unitPrice) + " cada";
    }).join("<br>");
    var options = STATUS_OPTIONS.map(function (s) {
      return '<option value="' + esc(s) + '"' + (d.status === s ? " selected" : "") + '>' + esc(s) + '</option>';
    }).join("");
    return '<article class="order-card admin-order" data-id="' + esc(o.id) + '">' +
      '<header class="order-date">' + esc(fmtDate(d.createdAt) || fmtDate(d.createdAtMs) || "Pedido") + '</header>' +
      '<p class="admin-order-customer"><strong>' + esc(d.customerName || "Cliente") + '</strong>' +
      (d.customerEmail ? ' · ' + esc(d.customerEmail) : "") +
      (d.customerWhatsapp ? ' · ' + esc(d.customerWhatsapp) : "") + '</p>' +
      '<div class="order-item"><span>' + items + '</span></div>' +
      '<div class="order-total"><span>Total</span><strong>' + brl(d.total) + '</strong></div>' +
      (d.address ? '<p class="order-address">Entrega em: ' + esc(d.address) + '</p>' : "") +
      '<div class="field admin-status-field"><label>Andamento do pedido</label>' +
      '<select class="admin-status-select" data-id="' + esc(o.id) + '">' + options + '</select></div>' +
      '</article>';
  }).join("");
  el.querySelectorAll(".admin-status-select").forEach(function (sel) {
    sel.addEventListener("change", function () {
      changeOrderStatus(sel.getAttribute("data-id"), sel.value, sel);
    });
  });
}
async function changeOrderStatus(id, status, sel) {
  if (!db) return;
  sel.disabled = true;
  try {
    /* Atualiza a cópia do painel e a cópia da conta do cliente (é de
       lá que o "Acompanhar pedido" lê o andamento). */
    await updateDoc(doc(db, "orders", id), {
      status: status,
      statusUpdatedAt: serverTimestamp()
    });
    var order = null;
    if (ordersCache) {
      ordersCache.forEach(function (o) { if (o.id === id) order = o; });
    }
    if (order && order.data.uid) {
      await updateDoc(doc(db, "users", order.data.uid, "orders", id), {
        status: status,
        statusUpdatedAt: serverTimestamp()
      });
    }
    if (order) order.data.status = status;
    sel.disabled = false;
  } catch (e) {
    sel.disabled = false;
    alert("Não foi possível atualizar o status. Tente novamente.");
    loadOrders();
  }
}

/* ---------- vitrine ---------- */
function splitList(v) {
  return String(v || "").split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x; });
}
async function loadProductsAdmin() {
  var el = $("admin-products-list");
  var importEl = $("admin-products-import");
  if (!el) return;
  try {
    var meta = await getDoc(doc(db, "meta", "catalog"));
    var imported = meta.exists() && Number(meta.data().count) > 0;
    if (importEl) {
      importEl.innerHTML = imported
        ? ""
        : '<div class="admin-import-box"><p><strong>O catálogo ainda não está no banco de dados do painel.</strong><br>' +
          'Importe o catálogo atual (os 118 perfumes do site) para poder editar, ocultar e excluir pela vitrine. Depois da importação, o site passa a ler o catálogo daqui.</p>' +
          '<button type="button" class="btn btn-green" id="admin-import-btn">Importar catálogo atual (118 perfumes)</button></div>';
      var btn = $("admin-import-btn");
      if (btn) btn.addEventListener("click", importCatalog);
    }
    var snap = await getDocs(query(collection(db, "products"), orderBy("num", "asc")));
    var list = [];
    snap.forEach(function (d) { list.push({ id: d.id, data: d.data() || {} }); });
    productsCache = list;
    productsByCode = {};
    list.forEach(function (p) { productsByCode[p.data.code] = p.data; });
    renderProductsAdmin();
  } catch (e) {
    el.innerHTML = '<p class="orders-empty">Não foi possível carregar a vitrine. Tente novamente em instantes.</p>';
  }
}
function renderProductsAdmin() {
  var el = $("admin-products-list");
  if (!el || !productsCache) return;
  var q = ($("admin-products-search").value || "").trim().toLowerCase();
  var list = productsCache.filter(function (p) {
    if (!q) return true;
    var hay = [p.data.code, p.data.name, p.data.brand, p.data.family].join(" ").toLowerCase();
    return hay.indexOf(q) !== -1;
  });
  if (list.length === 0) {
    el.innerHTML = '<p class="orders-empty">Nenhum perfume encontrado.</p>';
    return;
  }
  el.innerHTML = list.map(function (p) {
    var d = p.data;
    var hidden = d.hidden === true;
    return '<article class="order-card admin-product" data-code="' + esc(d.code) + '">' +
      '<div class="admin-product-top"><strong>' + esc(d.code) + '</strong>' +
      (hidden ? '<span class="admin-hidden-badge">Oculto</span>' : "") +
      '<span class="admin-product-name">' + esc(d.name || "") + (d.brand ? " · " + esc(d.brand) : "") + '</span></div>' +
      '<p class="admin-product-meta">' + esc(d.gender || "") + ' · ' + esc(d.family || "") +
      ' · 25ml ' + brl(d.prices && d.prices[25]) + ' · 50ml ' + brl(d.prices && d.prices[50]) +
      ' · 100ml ' + brl(d.prices && d.prices[100]) + '</p>' +
      '<div class="admin-product-actions">' +
      '<button type="button" class="btn btn-outline admin-p-edit" data-code="' + esc(d.code) + '">Editar</button>' +
      '<button type="button" class="btn btn-outline admin-p-hide" data-code="' + esc(d.code) + '">' + (hidden ? "Exibir" : "Ocultar") + '</button>' +
      '<button type="button" class="btn btn-outline admin-p-del" data-code="' + esc(d.code) + '">Excluir</button>' +
      '</div></article>';
  }).join("");
  el.querySelectorAll(".admin-p-edit").forEach(function (b) {
    b.addEventListener("click", function () { openProductForm(b.getAttribute("data-code")); });
  });
  el.querySelectorAll(".admin-p-hide").forEach(function (b) {
    b.addEventListener("click", function () { toggleHideProduct(b.getAttribute("data-code")); });
  });
  el.querySelectorAll(".admin-p-del").forEach(function (b) {
    b.addEventListener("click", function () { deleteProduct(b.getAttribute("data-code"), b); });
  });
}
async function importCatalog() {
  var btn = $("admin-import-btn");
  if (btn) { btn.disabled = true; btn.textContent = "Importando…"; }
  try {
    var res = await fetch("data/products.json");
    if (!res.ok) throw new Error("products.json não carregou");
    var data = await res.json();
    if (!Array.isArray(data) || data.length === 0) throw new Error("catálogo vazio");
    var batch = writeBatch(db);
    data.forEach(function (p) {
      batch.set(doc(db, "products", String(p.code)), {
        code: String(p.code),
        num: Number(p.num) || 0,
        name: String(p.name || ""),
        brand: String(p.brand || ""),
        aliases: Array.isArray(p.aliases) ? p.aliases : [],
        gender: String(p.gender || ""),
        family: String(p.family || ""),
        desc: (typeof p.desc === "string") ? p.desc : null,
        pyramid: {
          topo: (p.pyramid && p.pyramid.topo) || [],
          coracao: (p.pyramid && p.pyramid.coracao) || [],
          fundo: (p.pyramid && p.pyramid.fundo) || []
        },
        prices: {
          25: Number((p.prices && p.prices[25]) || 0),
          50: Number((p.prices && p.prices[50]) || 0),
          100: Number((p.prices && p.prices[100]) || 0)
        },
        image: String(p.image || ""),
        hidden: false
      });
    });
    await batch.commit();
    await setDoc(doc(db, "meta", "catalog"), { count: data.length, importedAt: serverTimestamp(), source: "products.json" });
    productsCache = null;
    await loadProductsAdmin();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Importar catálogo atual (118 perfumes)"; }
    alert("Não foi possível importar o catálogo. Verifique a conexão e tente novamente.");
  }
}
function openProductForm(code) {
  var wrap = $("admin-product-form-wrap");
  var form = $("admin-product-form");
  if (!wrap || !form) return;
  editingCode = code || null;
  editingImage = "";
  form.reset();
  var saveBtn = $("admin-product-save");
  if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar perfume"; }
  $("admin-p-photo-preview").innerHTML = "";
  $("admin-product-msg").textContent = "";
  var codeInput = $("admin-p-code");
  if (code) {
    var p = productsByCode[code];
    if (!p) return;
    $("admin-product-form-title").textContent = "Editar " + code;
    codeInput.value = p.code;
    codeInput.disabled = true;
    $("admin-p-name").value = p.name || "";
    $("admin-p-brand").value = p.brand || "";
    $("admin-p-aliases").value = (p.aliases || []).join(", ");
    $("admin-p-gender").value = p.gender || "";
    $("admin-p-family").value = p.family || "";
    $("admin-p-desc").value = p.desc || "";
    $("admin-p-topo").value = ((p.pyramid && p.pyramid.topo) || []).join(", ");
    $("admin-p-coracao").value = ((p.pyramid && p.pyramid.coracao) || []).join(", ");
    $("admin-p-fundo").value = ((p.pyramid && p.pyramid.fundo) || []).join(", ");
    $("admin-p-price25").value = (p.prices && p.prices[25]) || "";
    $("admin-p-price50").value = (p.prices && p.prices[50]) || "";
    $("admin-p-price100").value = (p.prices && p.prices[100]) || "";
    editingImage = p.image || "";
    if (editingImage) $("admin-p-photo-preview").innerHTML = '<img src="' + esc(editingImage) + '" alt="Foto atual" class="admin-photo-preview">';
  } else {
    $("admin-product-form-title").textContent = "Adicionar perfume";
    codeInput.disabled = false;
    $("admin-p-price25").value = 40;
    $("admin-p-price50").value = 70;
    $("admin-p-price100").value = 115;
  }
  wrap.hidden = false;
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
}
function closeProductForm() {
  var wrap = $("admin-product-form-wrap");
  if (wrap) wrap.hidden = true;
  editingCode = null;
  editingImage = "";
}
/* ---------- foto do perfume ---------- */
/* A foto vai para o Storage quando ele está ligado (plano Blaze) e,
   sem ele, é comprimida e guardada no próprio perfume (data URL) —
   funciona no plano gratuito, sem custo e sem conta de faturamento.
   O site aceita os dois formatos. */
function compressToDataURL(file, maxSide, quality) {
  return new Promise(function (resolve, reject) {
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      URL.revokeObjectURL(url);
      var w = img.naturalWidth, h = img.naturalHeight;
      var scale = Math.min(1, maxSide / Math.max(w, h));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("foto")); };
    img.src = url;
  });
}
async function uploadPhoto(code, file) {
  if (STORAGE_ENABLED && storage) {
    try {
      var up = await uploadBytes(storageRef(storage, "product-images/" + code + ".jpg"), file);
      return await getDownloadURL(up.ref);
    } catch (e) { /* sem Storage: guarda a foto no banco de dados */ }
  }
  return await compressToDataURL(file, 700, 0.78);
}
async function saveProductForm(event) {
  event.preventDefault();
  var msg = $("admin-product-msg");
  function fail(t) { if (msg) { msg.textContent = t; msg.className = "auth-msg auth-msg--error"; } }
  var code = String($("admin-p-code").value || "").trim().toUpperCase();
  if (!/^SP-\d{1,3}$/.test(code)) { fail("Código inválido. Use o formato SP-122, por exemplo."); return; }
  var num = Number(code.replace("SP-", ""));
  var name = String($("admin-p-name").value || "").trim().slice(0, 120);
  var brand = String($("admin-p-brand").value || "").trim().slice(0, 120);
  var gender = String($("admin-p-gender").value || "");
  var family = String($("admin-p-family").value || "").trim().slice(0, 120);
  var desc = String($("admin-p-desc").value || "").trim().slice(0, 1000) || null;
  var prices = {
    25: Number($("admin-p-price25").value) || 0,
    50: Number($("admin-p-price50").value) || 0,
    100: Number($("admin-p-price100").value) || 0
  };
  var saveBtn = $("admin-product-save");
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Salvando…"; }
  try {
    if (!editingCode) {
      var exists = await getDoc(doc(db, "products", code));
      if (exists.exists()) { fail("Já existe um perfume com o código " + code + "."); if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar perfume"; } return; }
    }
    var image = editingImage;
    var file = $("admin-p-photo").files && $("admin-p-photo").files[0];
    if (file) {
      try {
        image = await uploadPhoto(code, file);
      } catch (e) {
        fail("Não foi possível usar essa foto. Tente outra imagem.");
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar perfume"; }
        return;
      }
    }
    var data = {
      code: code,
      num: num,
      name: name,
      brand: brand,
      aliases: splitList($("admin-p-aliases").value),
      gender: gender,
      family: family,
      desc: desc,
      pyramid: {
        topo: splitList($("admin-p-topo").value),
        coracao: splitList($("admin-p-coracao").value),
        fundo: splitList($("admin-p-fundo").value)
      },
      prices: prices,
      image: image,
      hidden: editingCode ? !!(productsByCode[editingCode] && productsByCode[editingCode].hidden) : false,
      updatedAt: serverTimestamp()
    };
    await setDoc(doc(db, "products", code), data);
    productsCache = null;
    await loadProductsAdmin();
    closeProductForm();
  } catch (e) {
    fail("Não foi possível salvar o perfume. Tente novamente.");
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar perfume"; }
  }
}
async function toggleHideProduct(code) {
  var p = productsByCode[code];
  if (!p) return;
  try {
    await updateDoc(doc(db, "products", code), { hidden: !(p.hidden === true), updatedAt: serverTimestamp() });
    productsCache = null;
    await loadProductsAdmin();
  } catch (e) {
    alert("Não foi possível alterar a visibilidade. Tente novamente.");
  }
}
/* Excluir em dois toques (sem o diálogo nativo do navegador, que
   alguns navegadores bloqueiam): o primeiro toque pede confirmação,
   o segundo exclui de verdade. */
async function deleteProduct(code, btn) {
  if (!btn || btn.getAttribute("data-confirm") !== "1") {
    if (btn) {
      btn.setAttribute("data-confirm", "1");
      btn.textContent = "Confirmar exclusão?";
      setTimeout(function () {
        if (btn.isConnected) { btn.removeAttribute("data-confirm"); btn.textContent = "Excluir"; }
      }, 5000);
    }
    return;
  }
  btn.disabled = true;
  btn.textContent = "Excluindo…";
  try {
    await deleteDoc(doc(db, "products", code));
    productsCache = null;
    await loadProductsAdmin();
  } catch (e) {
    alert("Não foi possível excluir. Tente novamente.");
    await loadProductsAdmin();
  }
}

/* ---------- headline ---------- */
/* A headline da página inicial vive no documento meta/hero: título,
   parte em dourado, texto, botão (texto e link) e foto do frasco.
   Sem documento, o site mostra o que está no HTML — por isso o
   formulário abre já preenchido com esses valores padrão. */
async function loadHeroAdmin() {
  if (!db) return;
  var hero = Object.assign({}, HERO_DEFAULTS);
  try {
    var snap = await getDoc(doc(db, "meta", "hero"));
    if (snap.exists()) {
      var d = snap.data() || {};
      if (typeof d.title === "string" && d.title.trim()) hero.title = d.title;
      if (typeof d.gold === "string") hero.gold = d.gold;
      if (typeof d.lead === "string" && d.lead.trim()) hero.lead = d.lead;
      if (typeof d.btnText === "string" && d.btnText.trim()) hero.btnText = d.btnText;
      if (typeof d.btnLink === "string" && d.btnLink.trim()) hero.btnLink = d.btnLink;
      if (typeof d.image === "string") hero.image = d.image;
    }
  } catch (e) { /* sem o documento, mostra o padrão */ }
  heroImage = hero.image || "";
  $("admin-hero-title").value = hero.title;
  $("admin-hero-gold").value = hero.gold;
  $("admin-hero-lead").value = hero.lead;
  $("admin-hero-btn-text").value = hero.btnText;
  $("admin-hero-btn-link").value = hero.btnLink;
  var photo = $("admin-hero-photo");
  if (photo) photo.value = "";
  var prev = $("admin-hero-photo-preview");
  if (prev) {
    var src = heroImage || "images/frasco-sp.png";
    prev.innerHTML = '<img src="' + esc(src) + '" alt="Foto atual da headline" class="admin-photo-preview">';
  }
  var msg = $("admin-hero-msg");
  if (msg) { msg.textContent = ""; msg.className = "auth-msg"; }
}
async function saveHeroForm(event) {
  event.preventDefault();
  if (!db) return;
  var msg = $("admin-hero-msg");
  function fail(t) { if (msg) { msg.textContent = t; msg.className = "auth-msg auth-msg--error"; } }
  function ok(t) { if (msg) { msg.textContent = t; msg.className = "auth-msg"; } }
  var title = String($("admin-hero-title").value || "").trim().slice(0, 200);
  var gold = String($("admin-hero-gold").value || "").trim().slice(0, 120);
  var lead = String($("admin-hero-lead").value || "").trim().slice(0, 500);
  var btnText = String($("admin-hero-btn-text").value || "").trim().slice(0, 80);
  var btnLink = String($("admin-hero-btn-link").value || "").trim().slice(0, 300);
  if (!title) { fail("Escreva um título para a headline."); return; }
  if (!lead) { fail("Escreva o texto abaixo do título."); return; }
  if (gold && title.indexOf(gold) === -1) { fail("A parte em dourado precisa ser um trecho do título."); return; }
  var saveBtn = $("admin-hero-save");
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Salvando…"; }
  try {
    var image = heroImage;
    var file = $("admin-hero-photo").files && $("admin-hero-photo").files[0];
    if (file) {
      try {
        image = await uploadPhoto("hero", file);
      } catch (e) {
        fail("Não foi possível usar essa foto. Tente outra imagem.");
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar headline"; }
        return;
      }
    }
    await setDoc(doc(db, "meta", "hero"), {
      title: title,
      gold: gold,
      lead: lead,
      btnText: btnText || HERO_DEFAULTS.btnText,
      btnLink: btnLink || HERO_DEFAULTS.btnLink,
      image: image,
      updatedAt: serverTimestamp()
    });
    heroImage = image;
    var photo = $("admin-hero-photo");
    if (photo) photo.value = "";
    ok("Headline salva — já está no ar na página inicial.");
  } catch (e) {
    fail("Não foi possível salvar a headline. Tente novamente.");
  }
  if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Salvar headline"; }
}
/* Restaurar padrão em dois toques: o primeiro pede confirmação, o
   segundo apaga o documento — e o site volta a mostrar o que está
   no HTML da página inicial. */
async function resetHero(btn) {
  if (!db) return;
  if (!btn || btn.getAttribute("data-confirm") !== "1") {
    if (btn) {
      btn.setAttribute("data-confirm", "1");
      btn.textContent = "Confirmar restauração?";
      setTimeout(function () {
        if (btn.isConnected) { btn.removeAttribute("data-confirm"); btn.textContent = "Restaurar padrão"; }
      }, 5000);
    }
    return;
  }
  btn.disabled = true;
  btn.textContent = "Restaurando…";
  try {
    await deleteDoc(doc(db, "meta", "hero"));
    await loadHeroAdmin();
    var msg = $("admin-hero-msg");
    if (msg) { msg.textContent = "Headline voltou ao padrão."; msg.className = "auth-msg"; }
  } catch (e) {
    var m = $("admin-hero-msg");
    if (m) { m.textContent = "Não foi possível restaurar. Tente novamente."; m.className = "auth-msg auth-msg--error"; }
  }
  btn.disabled = false;
  btn.textContent = "Restaurar padrão";
  btn.removeAttribute("data-confirm");
}

/* ---------- acesso ---------- */
function wireUI() {
  ["dashboard", "orders", "products", "hero"].forEach(function (n) {
    var tab = $("admin-tab-" + n);
    if (tab) tab.addEventListener("click", function () { showTab(n); });
  });
  var search = $("admin-products-search");
  if (search) search.addEventListener("input", renderProductsAdmin);
  var addBtn = $("admin-product-add");
  if (addBtn) addBtn.addEventListener("click", function () { openProductForm(null); });
  var cancelBtn = $("admin-product-cancel");
  if (cancelBtn) cancelBtn.addEventListener("click", closeProductForm);
  var form = $("admin-product-form");
  if (form) form.addEventListener("submit", saveProductForm);
  var photo = $("admin-p-photo");
  if (photo) {
    photo.addEventListener("change", function () {
      var f = photo.files && photo.files[0];
      var prev = $("admin-p-photo-preview");
      if (f && prev) {
        var url = URL.createObjectURL(f);
        prev.innerHTML = '<img src="' + esc(url) + '" alt="Prévia da foto" class="admin-photo-preview">';
      }
    });
  }
  var heroForm = $("admin-hero-form");
  if (heroForm) heroForm.addEventListener("submit", saveHeroForm);
  var heroReset = $("admin-hero-reset");
  if (heroReset) heroReset.addEventListener("click", function () { resetHero(heroReset); });
  var heroPhoto = $("admin-hero-photo");
  if (heroPhoto) {
    heroPhoto.addEventListener("change", function () {
      var f = heroPhoto.files && heroPhoto.files[0];
      var prev = $("admin-hero-photo-preview");
      if (f && prev) {
        var url = URL.createObjectURL(f);
        prev.innerHTML = '<img src="' + esc(url) + '" alt="Prévia da foto" class="admin-photo-preview">';
      }
    });
  }
}

if (auth) {
  onAuthStateChanged(auth, function (user) {
    if (!gateEl) gateEl = $("admin-gate");
    if (!panelEl) panelEl = $("admin-panel");
    if (!user) {
      if (gateEl) gateEl.innerHTML = '<p class="admin-gate-text"><strong>Área do administrador.</strong><br>Entre com a conta de administrador usando o botão “Entrar” no topo da página.</p>';
      if (panelEl) panelEl.hidden = true;
      return;
    }
    if (!isAdmin(user)) {
      if (gateEl) gateEl.innerHTML = '<p class="admin-gate-text"><strong>Acesso restrito.</strong><br>Esta página é só para o administrador da SP Parfum. <a href="index.html">Voltar para a loja</a>.</p>';
      if (panelEl) panelEl.hidden = true;
      return;
    }
    if (gateEl) gateEl.innerHTML = "";
    if (panelEl) panelEl.hidden = false;
    /* A vitrine primeiro (o top 10 usa os nomes dos perfumes), depois o dashboard. */
    loadProductsAdmin().then(function () { loadDashboard(); });
  });
}
wireUI();
