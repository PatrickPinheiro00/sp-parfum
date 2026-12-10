/* SP Parfum — catálogo, filtros, modal de detalhes e carrinho.
   Site estático, sem build step. Dados em data/products.json.
   Pedidos vão para o WhatsApp (85) 98639-2217. */
(function () {
  "use strict";

  var WHATSAPP_NUMBER = "5585986392217";
  var CART_KEY = "spparfum-cart-v1";
  var SIZES = [25, 50, 100];

  var products = [];
  var byCode = {};
  var selectedSizes = {}; // code -> size (25 | 50 | 100)
  var cart = loadCart();
  var filters = { q: "", family: "", gender: "", note: "", sort: "name" };
  var currentModalCode = null;

  var grid, countEl, emptyEl, activeFiltersEl, clearFiltersBtn;
  var searchInput, familySelect, genderSelect, noteSelect, sortSelect;
  var modalOverlay, modalContent;
  var drawer, drawerOverlay, cartItemsEl, cartTotalEl, cartCountEls, checkoutBtn;

  /* ---------- utilidades ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function brl(v) {
    return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }
  function waLink(message) {
    return "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(message);
  }
  function sizeOf(code) { return selectedSizes[code] || 25; }
  function priceOf(code, size) { return byCode[code].prices[String(size)]; }
  function trackEvent(name, params) {
    try {
      if (window.SPTracking && typeof window.SPTracking.track === "function") {
        window.SPTracking.track(name, params || {});
      }
    } catch (e) { /* medição nunca trava a loja */ }
  }
  function productTracking(code, size, qty) {
    var p = byCode[code] || {};
    var unit = p.prices ? Number(p.prices[String(size)] || 0) : 0;
    return {
      currency: "BRL",
      value: unit * (qty || 1),
      content_ids: [code + "-" + size + "ml"],
      content_type: "product",
      content_name: code + " " + size + "ml",
      content_category: p.family || "",
      items: [{ item_id: code + "-" + size + "ml", item_name: code + " " + size + "ml", item_category: p.family || "", price: unit, quantity: qty || 1 }]
    };
  }

  /* ---------- carrinho ---------- */
  /* Validação do carrinho (segurança):
     - Só entram código (string), tamanho (25/50/100) e quantidade (inteiro 1..99).
     - Quantidade é sempre tratada como número: texto, decimal ou valor
       estranho vindo do localStorage é descartado ou truncado.
     - Preço NUNCA vem do localStorage ou do DOM: só de products.json.
     - O localStorage guarda só código, tamanho e quantidade — nenhum
       dado pessoal. Se estiver corrompido, volta vazio. */
  function cleanCartItems(rawItems) {
    var seen = {};
    var clean = [];
    (rawItems || []).forEach(function (it) {
      if (!it || typeof it.code !== "string" || SIZES.indexOf(it.size) === -1) return;
      var qty = Math.trunc(Number(it.qty));
      if (!Number.isFinite(qty) || qty < 1) return;
      if (qty > 99) qty = 99;
      var key = it.code + "|" + it.size;
      if (seen[key]) seen[key].qty = Math.min(99, seen[key].qty + qty);
      else { var entry = { code: it.code, size: it.size, qty: qty }; seen[key] = entry; clean.push(entry); }
    });
    return clean;
  }
  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      // Corrompido ou com formato estranho -> começa vazio.
      if (!Array.isArray(parsed)) return [];
      return cleanCartItems(parsed);
    } catch (e) { return []; }
  }
  // Depois que o catálogo carrega, descarta itens com código inexistente.
  function sanitizeCart() {
    cart = cleanCartItems(cart.filter(function (it) { return byCode[it.code]; }));
    saveCart();
  }
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* sem armazenamento */ }
  }
  function cartQty() {
    return cart.reduce(function (n, it) { return n + it.qty; }, 0);
  }
  function cartTotal() {
    return cart.reduce(function (sum, it) {
      var p = byCode[it.code];
      return sum + (p ? p.prices[String(it.size)] * it.qty : 0);
    }, 0);
  }
  function addToCart(code, size) {
    var found = null;
    cart.forEach(function (it) {
      if (it.code === code && it.size === size) found = it;
    });
    if (found) found.qty += 1;
    else cart.push({ code: code, size: size, qty: 1 });
    saveCart();
    renderCart();
    trackEvent("add_to_cart", productTracking(code, size, 1));
    toast(code + " (" + size + "ml) adicionado ao carrinho");
  }
  function setQty(code, size, qty) {
    qty = Math.trunc(Number(qty));
    if (!Number.isFinite(qty)) qty = 0;
    cart.forEach(function (it) {
      if (it.code === code && it.size === size) it.qty = qty;
    });
    cart = cart.filter(function (it) { return it.qty > 0; });
    saveCart();
    renderCart();
  }
  function removeFromCart(code, size) {
    cart = cart.filter(function (it) { return !(it.code === code && it.size === size); });
    saveCart();
    renderCart();
  }

  /* Perfil da conta logada (auth.js), quando o login carregou.
     Se o login não carregou (sem rede, por exemplo), devolve null e o
     site segue funcionando como visitante — nunca quebra por isso. */
  function authProfile() {
    try {
      if (window.SPAuth && typeof window.SPAuth.getProfile === "function") {
        return window.SPAuth.getProfile();
      }
    } catch (e) { /* ignora */ }
    return null;
  }
  function cleanProfileField(v) {
    return typeof v === "string" ? v.trim().slice(0, 300) : "";
  }

  function renderCart() {
    var qty = cartQty();
    cartCountEls.forEach(function (el) {
      el.textContent = String(qty);
      el.classList.toggle("is-zero", qty === 0);
    });
    if (!cartItemsEl) return;
    var p = authProfile();
    var userLine = (p && p.name)
      ? '<p class="cart-user">Logado como <strong>' + esc(p.name) + '</strong></p>' : "";
    if (cart.length === 0) {
      cartItemsEl.innerHTML = userLine + '<p class="cart-empty">Seu carrinho está vazio.<br>Escolha um perfume e toque em “Adicionar ao carrinho”.</p>';
    } else {
      /* Antes do catálogo carregar, os preços ainda não são conhecidos:
         mostra "…" em vez de R$ 0,00, que era o valor errado exibido
         no primeiro instante quando o carrinho já vinha salvo. */
      var pricesReady = cart.every(function (it) { return !!byCode[it.code]; });
      cartItemsEl.innerHTML = userLine + cart.map(function (it) {
        var p = byCode[it.code];
        var unit = p ? p.prices[String(it.size)] : 0;
        var label = p ? (p.code + " · " + p.family) : it.code;
        return '<div class="cart-item">' +
          '<div class="cart-item-top"><strong>' + esc(it.code) + ' — ' + it.size + 'ml</strong>' +
          '<button class="cart-remove" data-action="remove" data-code="' + esc(it.code) + '" data-size="' + it.size + '">Remover</button></div>' +
          '<div class="cart-item-meta">' + esc(label) + ' · ' + (p ? brl(unit) + ' cada' : 'carregando preço…') + '</div>' +
          '<div class="cart-item-controls">' +
          '<button class="qty-btn" data-action="dec" data-code="' + esc(it.code) + '" data-size="' + it.size + '" aria-label="Diminuir quantidade">−</button>' +
          '<span class="qty">' + it.qty + '</span>' +
          '<button class="qty-btn" data-action="inc" data-code="' + esc(it.code) + '" data-size="' + it.size + '" aria-label="Aumentar quantidade">+</button>' +
          '<span class="cart-item-subtotal">' + (p ? brl(unit * it.qty) : '…') + '</span>' +
          '</div></div>';
      }).join("");
    }
    if (cartTotalEl) cartTotalEl.textContent = (cart.length > 0 && !pricesReady) ? "…" : brl(cartTotal());
    if (checkoutBtn) checkoutBtn.disabled = cart.length === 0;
  }

  function checkoutMessage() {
    var lines = ["Olá! Gostaria de pedir:"];
    /* Quem está logado envia os dados do cadastro junto — quem não está
       logado pede exatamente como antes, sem nenhuma mudança. */
    var p = authProfile();
    if (p && (p.name || p.whatsapp || p.address)) {
      lines.push("");
      lines.push("Meus dados:");
      if (cleanProfileField(p.name)) lines.push("Nome: " + cleanProfileField(p.name));
      if (cleanProfileField(p.whatsapp)) lines.push("WhatsApp: " + cleanProfileField(p.whatsapp));
      if (cleanProfileField(p.address)) lines.push("Endereço de entrega: " + cleanProfileField(p.address));
    }
    cart.forEach(function (it) {
      var p = byCode[it.code];
      var unit = p ? p.prices[String(it.size)] : 0;
      lines.push("• " + it.code + " - " + it.size + "ml - " + it.qty + "x - " + brl(unit * it.qty));
    });
    lines.push("Total: " + brl(cartTotal()));
    return lines.join("\n");
  }

  /* Pedido para o histórico da conta logada (auth.js grava no
     Firestore): cada escolha com valor por unidade, total e o
     endereço de entrega do momento. Só existe registro para quem está
     logado; visitante pede pelo WhatsApp como antes. */
  function buildOrder() {
    var p = authProfile();
    return {
      items: cart.map(function (it) {
        var prod = byCode[it.code];
        return {
          code: it.code,
          size: it.size,
          qty: it.qty,
          unitPrice: prod ? prod.prices[String(it.size)] : 0
        };
      }),
      total: cartTotal(),
      address: p ? p.address || "" : ""
    };
  }
  function recordOrder() {
    try {
      if (window.SPAuth && typeof window.SPAuth.saveOrder === "function") {
        var done = window.SPAuth.saveOrder(buildOrder());
        if (done && typeof done.catch === "function") done.catch(function () { /* o pedido no WhatsApp já foi enviado */ });
      }
    } catch (e) { /* o registro nunca pode travar o pedido */ }
  }

  function openDrawer() {
    renderCart();
    drawer.classList.add("open");
    drawerOverlay.classList.add("open");
    document.body.style.overflow = "hidden";
  }
  function closeDrawer() {
    drawer.classList.remove("open");
    drawerOverlay.classList.remove("open");
    document.body.style.overflow = "";
  }

  /* ---------- catálogo ---------- */
  function allNotes(p) {
    return p.pyramid.topo.concat(p.pyramid.coracao, p.pyramid.fundo);
  }
  function norm(s) {
    return String(s == null ? "" : s).toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function matches(p) {
    var q = norm(filters.q.trim());
    if (q) {
      /* Nome, marca e apelidos da inspiração ficam ocultos no card e no
         modal (mesmo padrão do site original), mas entram na busca — é
         assim que "212 Men", "Yara" ou "Lattafa" encontram o SP-XX.
         A busca ignora acentos, então "venus" acha "Vénus". */
      var hay = norm([p.code, p.name || "", p.brand || ""].concat(p.aliases || [])
        .concat([p.family, p.gender, p.desc || ""]).concat(allNotes(p))
        .join(" "));
      if (hay.indexOf(q) === -1) return false;
    }
    if (filters.family && p.family !== filters.family) return false;
    if (filters.gender && p.gender !== filters.gender) return false;
    if (filters.note && allNotes(p).indexOf(filters.note) === -1) return false;
    return true;
  }
  function sorted(list) {
    var copy = list.slice();
    if (filters.sort === "code") {
      copy.sort(function (a, b) { return a.num - b.num; }); // numérica: SP-01, SP-02, …, SP-100
    } else if (filters.sort === "price-asc") {
      copy.sort(function (a, b) { return priceOf(a.code, sizeOf(a.code)) - priceOf(b.code, sizeOf(b.code)); });
    } else if (filters.sort === "price-desc") {
      copy.sort(function (a, b) { return priceOf(b.code, sizeOf(b.code)) - priceOf(a.code, sizeOf(a.code)); });
    } else { // "name": Nome A-Z (o nome do perfume é o código)
      copy.sort(function (a, b) { return a.code.localeCompare(b.code, "pt-BR"); });
    }
    return copy;
  }
  function activeFilterCount() {
    var n = 0;
    if (filters.q.trim()) n++;
    if (filters.family) n++;
    if (filters.gender) n++;
    if (filters.note) n++;
    return n;
  }

  /* Fotos do card em carrossel: a foto da marca e, quando o perfume
     tem foto própria (inspiração ou enviada pelo administrador), ela
     também entra na rotação. Sem foto própria, o card mostra só a
     foto da marca. O carrossel troca de foto a cada 2 segundos
     (ver startCarousels) e o cliente também pode passar a foto com
     o dedo ou arrastando com o mouse (ver os ouvintes de ponteiro
     abaixo). Cada card começa de forma alternada: produtos ímpares
     (SP-01, SP-03...) começam na foto da marca e produtos pares
     (SP-02, SP-04...) começam na foto de inspiração, quando ela
     existe (ver visualHTML). */
  function carouselImages(p) {
    var list = ["images/frasco-card.jpg"];
    if (p.image && (/^images\/SP-\d+\.jpg$/.test(p.image) ||
        /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/sp-parfum-b7b71\.firebasestorage\.app\/o\//.test(p.image) ||
        /^data:image\/(jpeg|png|webp);base64,/.test(p.image))) {
      list.push(p.image);
    }
    return list;
  }

  function visualHTML(p, size) {
    var imgs = carouselImages(p);
    /* Início alternado pelo número do produto: ímpares (SP-01, SP-03...)
       começam na foto da marca (índice 0); pares (SP-02, SP-04...)
       começam na foto de inspiração (índice 1) quando ela existe.
       Sem foto própria, o módulo deixa o índice em 0. */
    var n = (typeof p.num === "number" ? p.num : parseInt(String(p.code).replace(/\D/g, ""), 10) || 0);
    var start = (n % 2 === 0 ? 1 : 0) % imgs.length;
    var html = '<div class="visual-carousel" data-idx="' + start + '">';
    for (var i = 0; i < imgs.length; i++) {
      html += '<img src="' + esc(imgs[i]) + '" alt="Perfume ' + esc(p.code) +
        '" loading="lazy" decoding="async" draggable="false"' + (i === start ? ' class="active"' : "") + '>';
    }
    return html + "</div>";
  }

  /* Um único temporizador para todos os carrosséis da página (cards e
     modal): a cada 2 segundos avança uma foto em cada carrossel. Novos
     cards (busca/filtros) e o modal são pegos automaticamente, porque
     a lista é lida a cada volta. Um card que o cliente acabou de passar
     com o dedo/o mouse não avança na volta seguinte: dá 2 segundos
     para ele ver a foto escolhida (ver data-last-manual). */
  var carouselTimer = null;
  function startCarousels() {
    if (carouselTimer) return;
    carouselTimer = setInterval(function () {
      var boxes = document.querySelectorAll(".visual-carousel");
      for (var b = 0; b < boxes.length; b++) {
        var box = boxes[b];
        var imgs = box.querySelectorAll("img");
        if (imgs.length < 2) continue;
        var lastManual = Number(box.getAttribute("data-last-manual") || 0);
        if (lastManual && Date.now() - lastManual < 2000) continue;
        var idx = Number(box.getAttribute("data-idx") || 0);
        imgs[idx].classList.remove("active");
        idx = (idx + 1) % imgs.length;
        imgs[idx].classList.add("active");
        box.setAttribute("data-idx", String(idx));
      }
    }, 2000);
  }

  /* Passar a foto com o dedo (celular) ou arrastando com o mouse:
     arrastar para a esquerda mostra a próxima foto, para a direita
     volta à anterior. Delegação no documento: vale para os cards e
     para o modal, inclusive os que aparecem depois de uma busca ou
     filtro. O CSS dá touch-action: pan-y ao carrossel, então a
     rolagem vertical da página continua funcionando e só o arrastar
     horizontal chega aqui. */
  function carouselSwipeTo(box, dir) {
    var imgs = box.querySelectorAll("img");
    if (imgs.length < 2) return;
    var idx = Number(box.getAttribute("data-idx") || 0);
    imgs[idx].classList.remove("active");
    idx = (idx + dir + imgs.length) % imgs.length;
    imgs[idx].classList.add("active");
    box.setAttribute("data-idx", String(idx));
    box.setAttribute("data-last-manual", String(Date.now()));
  }
  var swipeStart = null;
  document.addEventListener("pointerdown", function (e) {
    var box = e.target && e.target.closest ? e.target.closest(".visual-carousel") : null;
    if (!box) return;
    swipeStart = { box: box, x: e.clientX, y: e.clientY };
  });
  document.addEventListener("pointerup", function (e) {
    if (!swipeStart) return;
    var s = swipeStart; swipeStart = null;
    var dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      carouselSwipeTo(s.box, dx < 0 ? 1 : -1);
    }
  });
  document.addEventListener("pointercancel", function () { swipeStart = null; });

  function cardHTML(p) {
    var size = sizeOf(p.code);
    var sizeBtns = SIZES.map(function (s) {
      return '<button type="button" class="size-btn" data-action="size" data-code="' + esc(p.code) +
        '" data-size="' + s + '" aria-pressed="' + (s === size) + '">' + s + 'ml</button>';
    }).join("");
    return '<article class="card" data-code="' + esc(p.code) + '">' +
      '<div class="card-visual">' + visualHTML(p, "small") + '</div>' +
      '<div class="card-body">' +
      '<span class="card-eyebrow">PERFUME</span>' +
      '<h3 class="card-title">' + esc(p.code) + '</h3>' +
      '<p class="card-meta"><strong>' + esc(p.gender) + '</strong> · ' + esc(p.family) + '</p>' +
      '<div class="size-selector" role="group" aria-label="Tamanho do perfume ' + esc(p.code) + '">' + sizeBtns + '</div>' +
      '<p class="card-price" data-price-for="' + esc(p.code) + '">' + brl(priceOf(p.code, size)) + '</p>' +
      '<div class="card-actions">' +
      '<button type="button" class="btn btn-outline card-details" data-action="details" data-code="' + esc(p.code) + '">Ver detalhes</button>' +
      '<button type="button" class="btn-add" data-action="add" data-code="' + esc(p.code) + '">Adicionar ao carrinho</button>' +
      '</div></div></article>';
  }

  function renderCatalog() {
    if (!grid) return;
    var list = sorted(products.filter(matches));
    grid.innerHTML = list.map(cardHTML).join("");
    var total = list.length;
    countEl.textContent = total === 1 ? "1 FRAGRÂNCIA" : total + " FRAGRÂNCIAS";
    // Visibilidade por classe (não por style inline, para a CSP não bloquear).
    emptyEl.classList.toggle("is-hidden", total !== 0);
    var n = activeFilterCount();
    activeFiltersEl.textContent = n === 0 ? "" : n + (n === 1 ? " filtro ativo" : " filtros ativos");
    clearFiltersBtn.classList.toggle("is-hidden", n === 0);
  }

  function updateCardPrice(code) {
    var priceEl = grid && grid.querySelector('[data-price-for="' + code + '"]');
    if (priceEl) priceEl.textContent = brl(priceOf(code, sizeOf(code)));
    grid.querySelectorAll('[data-action="size"][data-code="' + code + '"]').forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(Number(btn.getAttribute("data-size")) === sizeOf(code)));
    });
  }

  function populateFilters() {
    var families = Array.from(new Set(products.map(function (p) { return p.family; })))
      .sort(function (a, b) { return a.localeCompare(b, "pt-BR"); });
    familySelect.innerHTML = '<option value="">Todas</option>' +
      families.map(function (f) { return '<option value="' + esc(f) + '">' + esc(f) + '</option>'; }).join("");
    var notes = Array.from(new Set(products.reduce(function (acc, p) {
      return acc.concat(allNotes(p));
    }, []))).filter(function (n) { return n !== "A confirmar"; })
      .sort(function (a, b) { return a.localeCompare(b, "pt-BR"); });
    noteSelect.innerHTML = '<option value="">Todas</option>' +
      notes.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join("");
  }

  /* ---------- modal de detalhes ---------- */
  function pyramidHTML(p) {
    function level(title, notes) {
      return '<div class="pyramid-level"><span>' + title + '</span><div class="pills">' +
        notes.map(function (n) { return '<span class="pill">' + esc(n) + '</span>'; }).join("") +
        '</div></div>';
    }
    return level("Notas de topo", p.pyramid.topo) +
      level("Notas de coração", p.pyramid.coracao) +
      level("Notas de fundo", p.pyramid.fundo);
  }

  function openModal(code) {
    var p = byCode[code];
    if (!p) return;
    currentModalCode = code;
    var size = sizeOf(code);
    var sizeRows = SIZES.map(function (s) {
      return '<button type="button" class="size-row" data-action="modal-size" data-code="' + esc(code) +
        '" data-size="' + s + '" aria-pressed="' + (s === size) + '"><span>' + s + 'ml</span><span>' +
        brl(p.prices[String(s)]) + '</span></button>';
    }).join("");
    modalContent.innerHTML =
      '<div class="modal-visual">' + visualHTML(p, "large") + '</div>' +
      '<div class="modal-content">' +
      '<div class="pills"><span class="pill pill--green">' + esc(p.gender) + '</span>' +
      '<span class="pill pill--outline">' + esc(p.family) + '</span></div>' +
      (p.desc ? '<h3>Descrição</h3><p>' + esc(p.desc) + '</p>' : '') +
      '<h3>Pirâmide olfativa</h3>' + pyramidHTML(p) +
      '<h3>Tamanhos</h3><div class="size-list">' + sizeRows + '</div>' +
      '<div class="modal-actions">' +
      '<a class="btn btn-green" target="_blank" rel="noopener noreferrer" data-modal-wa href="' +
      waLink("Olá! Tenho interesse no perfume " + code + " no tamanho " + size + "ml.") + '">Pedir no WhatsApp</a>' +
      '<button type="button" class="btn btn-gold" data-action="modal-add" data-code="' + esc(code) + '">Adicionar ao carrinho</button>' +
      '</div></div>';
    trackEvent("view_item", productTracking(code, size, 1));
    modalOverlay.querySelector('[data-modal-title]').textContent = code;
    try { history.replaceState(null, "", "?produto=" + code); } catch (e) { /* ignora */ }
    modalOverlay.classList.add("open");
    document.body.style.overflow = "hidden";
    modalOverlay.querySelector(".modal-close").focus();
  }
  function closeModal() {
    try { history.replaceState(null, "", window.location.pathname); } catch (e) { /* ignora */ }
    modalOverlay.classList.remove("open");
    document.body.style.overflow = "";
    currentModalCode = null;
  }
  function refreshModalSize(code) {
    if (currentModalCode !== code) return;
    var p = byCode[code];
    modalOverlay.querySelectorAll('[data-action="modal-size"]').forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(Number(btn.getAttribute("data-size")) === sizeOf(code)));
    });
    var wa = modalOverlay.querySelector("[data-modal-wa]");
    if (wa) wa.href = waLink("Olá! Tenho interesse no perfume " + code + " no tamanho " + sizeOf(code) + "ml.");
  }

  /* ---------- toast ---------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  /* ---------- inicialização ---------- */
  /* ---------- headline editável ---------- */
  /* Aplica os textos e a foto da headline salvos pelo administrador
     (documento meta/hero no Firestore). Sem documento, não muda nada:
     o site mostra o que está no HTML. O título pode ter uma parte em
     dourado — o trecho escrito no campo "dourado" vira o <span>. */
  function applyHero(hero) {
    if (!hero) return;
    var h1 = document.querySelector(".hero h1");
    if (h1 && hero.title) {
      if (hero.gold && hero.title.indexOf(hero.gold) !== -1) {
        h1.innerHTML = hero.title.split(hero.gold).map(esc)
          .join('<span class="gold">' + esc(hero.gold) + "</span>");
      } else {
        h1.textContent = hero.title;
      }
    }
    var lead = document.querySelector(".hero p.lead");
    if (lead && hero.lead) lead.textContent = hero.lead;
    var btn = document.querySelector(".hero .btn-light");
    if (btn) {
      if (hero.btnText) btn.textContent = hero.btnText;
      if (hero.btnLink) btn.setAttribute("href", hero.btnLink);
    }
    var img = document.querySelector(".hero-photo");
    if (img && hero.image) img.src = hero.image;
  }

  function init() {
    grid = $("grid"); countEl = $("catalog-count"); emptyEl = $("empty-state");
    activeFiltersEl = $("active-filters"); clearFiltersBtn = $("clear-filters");
    searchInput = $("search"); familySelect = $("filter-family");
    genderSelect = $("filter-gender"); noteSelect = $("filter-note"); sortSelect = $("sort");
    modalOverlay = $("modal-overlay"); modalContent = $("modal-content");
    drawer = $("cart-drawer"); drawerOverlay = $("drawer-overlay");
    cartItemsEl = $("cart-items"); cartTotalEl = $("cart-total"); checkoutBtn = $("checkout-btn");
    cartCountEls = Array.prototype.slice.call(document.querySelectorAll("[data-cart-count]"));

    // Abrir/fechar carrinho
    document.querySelectorAll("[data-open-cart]").forEach(function (btn) {
      btn.addEventListener("click", openDrawer);
    });
    $("close-cart").addEventListener("click", closeDrawer);
    drawerOverlay.addEventListener("click", closeDrawer);
    if (cartItemsEl) {
      cartItemsEl.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-action]");
        if (!btn) return;
        var code = btn.getAttribute("data-code");
        var size = Number(btn.getAttribute("data-size"));
        var action = btn.getAttribute("data-action");
        if (action === "inc") setQty(code, size, (cart.find(function (it) { return it.code === code && it.size === size; }) || { qty: 0 }).qty + 1);
        if (action === "dec") setQty(code, size, (cart.find(function (it) { return it.code === code && it.size === size; }) || { qty: 0 }).qty - 1);
        if (action === "remove") removeFromCart(code, size);
      });
    }
    if (checkoutBtn) {
      checkoutBtn.addEventListener("click", function () {
        if (cart.length === 0) return;
        trackEvent("begin_checkout", {
          currency: "BRL",
          value: cartTotal(),
          content_ids: cart.map(function (it) { return it.code + "-" + it.size + "ml"; }),
          content_type: "product",
          items: cart.map(function (it) {
            var prod = byCode[it.code];
            return { item_id: it.code + "-" + it.size + "ml", item_name: it.code + " " + it.size + "ml", price: prod ? prod.prices[String(it.size)] : 0, quantity: it.qty };
          })
        });
        trackEvent("whatsapp_click", { link_url: "https://wa.me/5585986392217" });
        recordOrder();
        window.open(waLink(checkoutMessage()), "_blank", "noopener,noreferrer");
      });
    }

    /* Barra inferior do celular: "Conta" abre o login/minha conta
       (o botão Entrar do cabeçalho já faz isso; aqui só repete o
       clique nele). O "Carrinho" da barra usa data-open-cart e já é
       ligado acima, junto com o botão do cabeçalho. */
    var bottomAccount = $("bottom-nav-account");
    if (bottomAccount) {
      bottomAccount.addEventListener("click", function () {
        var authBtn = $("auth-btn");
        if (authBtn) authBtn.click();
      });
    }
    /* Mostrar/ocultar os filtros no celular (a busca fica sempre
       visível; os demais campos só aparecem com o painel aberto). */
    var filtersToggle = $("filters-toggle");
    var filtersSection = $("filters");
    if (filtersToggle && filtersSection) {
      filtersToggle.addEventListener("click", function () {
        var open = filtersSection.classList.toggle("filters-open");
        filtersToggle.setAttribute("aria-expanded", String(open));
        filtersToggle.textContent = open ? "Ocultar filtros" : "Filtros";
      });
    }
    /* Botão flutuante some enquanto o cliente rola para baixo no
       celular e volta quando ele para ou rola para cima: fixo, o
       círculo ficava cobrindo os botões dos cards da coluna direita. */
    var waFloat = document.querySelector(".wa-float");
    if (waFloat) {
      var lastScrollY = window.scrollY || 0;
      var waFloatTimer = null;
      window.addEventListener("scroll", function () {
        var y = window.scrollY || 0;
        if (y > lastScrollY && y > 120) waFloat.classList.add("wa-float-hidden");
        else waFloat.classList.remove("wa-float-hidden");
        lastScrollY = y;
        clearTimeout(waFloatTimer);
        waFloatTimer = setTimeout(function () { waFloat.classList.remove("wa-float-hidden"); }, 900);
      }, { passive: true });
    }

    // Modal: fechar por X, clique fora e Escape (corrigido)
    if (modalOverlay) {
      modalOverlay.querySelector(".modal-close").addEventListener("click", closeModal);
      modalOverlay.addEventListener("click", function (e) {
        if (e.target === modalOverlay) closeModal();
      });
      modalContent.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-action]");
        if (!btn) return;
        var code = btn.getAttribute("data-code");
        if (btn.getAttribute("data-action") === "modal-size") {
          selectedSizes[code] = Number(btn.getAttribute("data-size"));
          refreshModalSize(code);
          updateCardPrice(code);
        }
        if (btn.getAttribute("data-action") === "modal-add") {
          addToCart(code, sizeOf(code));
          closeModal();
          openDrawer();
        }
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (modalOverlay && modalOverlay.classList.contains("open")) closeModal();
        else if (drawer && drawer.classList.contains("open")) closeDrawer();
      }
    });

    /* Quando o login muda (entrou/saiu/atualizou o cadastro), o carrinho
       mostra (ou esconde) o "Logado como ..." sem precisar recarregar. */
    window.addEventListener("spauth:change", renderCart);

    renderCart();

    /* Visita do dia (contador do painel do administrador): uma por
       sessão do navegador; nunca trava o site se o login não carregou. */
    try {
      if (window.SPAuth && typeof window.SPAuth.recordVisit === "function") {
        window.SPAuth.recordVisit();
      }
    } catch (e) { /* ignora */ }

    /* Headline editável: se o administrador salvou textos/foto no
       painel, eles substituem o que está no HTML; se não salvou
       nada, a headline fica como está. Nunca trava o site. */
    try {
      if (window.SPAuth && typeof window.SPAuth.loadHero === "function") {
        window.SPAuth.loadHero().then(function (hero) { applyHero(hero); }).catch(function () { /* mantém o HTML */ });
      }
    } catch (e) { /* ignora */ }

    // Catálogo (só na home)
    if (!grid) return;
    /* A vitrine vive no Firestore quando o administrador já importou o
       catálogo (para poder editar, ocultar e excluir pela vitrine); se
       ainda não houver catálogo lá, ou se o Firestore falhar, usa o
       data/products.json como antes. */
    var productsPromise;
    try {
      if (window.SPAuth && typeof window.SPAuth.loadProducts === "function") {
        productsPromise = window.SPAuth.loadProducts().then(function (list) {
          if (Array.isArray(list)) return list;
          throw new Error("sem catálogo no Firestore");
        });
      } else {
        productsPromise = Promise.reject(new Error("login não carregou"));
      }
    } catch (e) {
      productsPromise = Promise.reject(e);
    }
    productsPromise.catch(function () {
      return fetch("data/products.json").then(function (res) {
        if (!res.ok) throw new Error("products.json não carregou");
        return res.json();
      });
    })
      .then(function (data) {
        products = data;
        byCode = {};
        products.forEach(function (p) { byCode[p.code] = p; });
        sanitizeCart(); // descarta itens do carrinho com código inexistente
        renderCart();
        populateFilters();
        renderCatalog();
        startCarousels();
        // Link direto por perfume (QR Code): ?produto=SP-15 abre os detalhes
        try {
          var qp = new URLSearchParams(window.location.search).get("produto");
          if (qp && byCode[qp.toUpperCase()]) openModal(qp.toUpperCase());
        } catch (e) { /* ignora */ }
      })
      .catch(function () {
        grid.innerHTML = "";
        emptyEl.style.display = "";
        emptyEl.querySelector("h3").textContent = "Não foi possível carregar o catálogo";
        emptyEl.querySelector("p").textContent = "Verifique sua conexão e recarregue a página.";
      });

    var searchTrackTimer = null;
    searchInput.addEventListener("input", function () {
      filters.q = searchInput.value;
      renderCatalog();
      clearTimeout(searchTrackTimer);
      searchTrackTimer = setTimeout(function () {
        var term = filters.q.trim();
        if (term.length >= 2) trackEvent("search", { search_term: term.slice(0, 80) });
      }, 900);
    });
    familySelect.addEventListener("change", function () { filters.family = familySelect.value; renderCatalog(); });
    genderSelect.addEventListener("change", function () { filters.gender = genderSelect.value; renderCatalog(); });
    noteSelect.addEventListener("change", function () { filters.note = noteSelect.value; renderCatalog(); });
    sortSelect.addEventListener("change", function () { filters.sort = sortSelect.value; renderCatalog(); });
    clearFiltersBtn.addEventListener("click", function () {
      filters = { q: "", family: "", gender: "", note: "", sort: filters.sort };
      searchInput.value = ""; familySelect.value = ""; genderSelect.value = ""; noteSelect.value = "";
      renderCatalog();
    });
    // Botão "Limpar filtros" do estado vazio (sem script inline no HTML).
    var emptyClear = $("empty-clear");
    if (emptyClear) {
      emptyClear.addEventListener("click", function () { clearFiltersBtn.click(); });
    }

    grid.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-action]");
      if (!btn) {
        /* Tocar na foto do card abre os detalhes, como na Shopee e no
           TikTok Shop. Não abre se o toque foi um arrastar de foto:
           o carrossel marca data-last-manual a cada passada manual. */
        var visual = e.target.closest(".visual-carousel");
        if (visual) {
          var lastManual = Number(visual.getAttribute("data-last-manual") || 0);
          if (!lastManual || Date.now() - lastManual > 500) {
            var card = visual.closest(".card");
            if (card) openModal(card.getAttribute("data-code"));
          }
        }
        return;
      }
      var code = btn.getAttribute("data-code");
      var action = btn.getAttribute("data-action");
      if (action === "size") {
        selectedSizes[code] = Number(btn.getAttribute("data-size"));
        updateCardPrice(code);
        if (currentModalCode === code) refreshModalSize(code);
      }
      if (action === "details") openModal(code);
      if (action === "add") addToCart(code, sizeOf(code));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
