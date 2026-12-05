/* SP Parfum — login e conta (Firebase Auth + Firestore).
   Módulo ES que carrega o SDK do Firebase via CDN (gstatic).
   Provedores ativos: Google, Facebook e E-mail/Senha (Facebook ativado
   no console do Firebase em 2026-12-04, app Meta "SP Parfum").
   Senhas nunca são guardadas pelo site: só o Firebase Auth as trata.
   A única coisa escrita no localStorage por este arquivo é a data e
   hora do login (para a sessão valer 24 horas, ver abaixo). */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  FacebookAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  updateProfile,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  addDoc,
  query,
  orderBy,
  limit,
  getDocs,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* E-mail do administrador (único). A comparação é feita em minúsculas.
   O bloqueio de verdade está nas regras do Firestore/Storage (o e-mail
   vem no token de autenticação); aqui é só a porta de entrada da
   interface — quem não é administrador nem vê o painel. */
var ADMIN_EMAIL = "patrick.pinheiro00@gmail.com";
function isAdminUser() {
  return !!currentUser && String(currentUser.email || "").toLowerCase() === ADMIN_EMAIL;
}

var config = window.SP_FIREBASE_CONFIG || null;
var auth = null;
var db = null;
var currentUser = null;
/* Perfil em memória: { name, whatsapp, address, email } ou null. */
var profile = null;
var profileComplete = false;
var changeListeners = [];

/* Interface que o app.js (carrinho/checkout) usa. Existe sempre, mesmo
   que o Firebase não carregue — assim o site nunca quebra por causa do login. */
window.SPAuth = {
  getProfile: function () { return profile ? Object.assign({}, profile) : null; },
  getUser: function () {
    return currentUser ? { uid: currentUser.uid, email: currentUser.email || "" } : null;
  },
  onChange: function (cb) { if (typeof cb === "function") changeListeners.push(cb); },
  /* Grava o pedido no histórico da conta (users/{uid}/orders). Só
     existe pedido registrado para quem está logado; visitante pede
     pelo WhatsApp como antes, sem registro. O pedido real continua
     sendo o que chega no WhatsApp — o histórico é só o registro para
     o cliente rever datas, escolhas e valores. Devolve uma Promise
     que resolve true/false (nunca rejeita: o checkout não pode travar
     por causa do registro). */
  saveOrder: function (order) {
    return saveOrder(order);
  },
  /* Verdadeiro só quando quem está logado é o administrador. */
  isAdmin: function () { return isAdminUser(); },
  /* Catálogo da vitrine (Firestore, com volta para o products.json).
     Devolve a lista de perfumes visíveis ou null quando ainda não há
     catálogo no Firestore (aí o app.js usa o products.json). */
  loadProducts: function () { return loadProductsFromStore(); },
  /* Headline da página inicial (Firestore, documento meta/hero).
     Devolve os textos/foto editados pelo administrador, ou null
     quando ele nunca salvou nada (aí o site usa o que está no HTML). */
  loadHero: function () { return loadHeroFromStore(); },
  /* Registra uma visita do dia (contador do painel do administrador).
     Conta uma vez por sessão do navegador. Nunca trava o site. */
  recordVisit: function () { recordVisit(); }
};

function notifyChange() {
  changeListeners.forEach(function (cb) { try { cb(profile); } catch (e) { /* ignora */ } });
  window.dispatchEvent(new CustomEvent("spauth:change"));
}

function cleanStr(v, max) {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max || 200);
}

/* ---------- catálogo da vitrine (Firestore) ---------- */
/* O catálogo passa a viver no Firestore (coleção "products") para o
   administrador poder editar pela própria vitrine. A importação é
   feita uma vez pelo painel do administrador ("Importar catálogo"),
   que grava os 118 perfumes e um documento meta/catalog com a
   quantidade. Enquanto não houver meta, ou se o Firestore falhar, o
   site usa o data/products.json como antes — o catálogo nunca some. */
function normalizeProduct(p) {
  function arr(v) { return Array.isArray(v) ? v.map(function (x) { return String(x); }) : []; }
  var prices = (p && p.prices) || {};
  return {
    code: String((p && p.code) || ""),
    num: Number((p && p.num) || 0),
    name: String((p && p.name) || ""),
    brand: String((p && p.brand) || ""),
    aliases: arr(p && p.aliases),
    gender: String((p && p.gender) || ""),
    family: String((p && p.family) || ""),
    desc: (p && typeof p.desc === "string") ? p.desc : null,
    pyramid: {
      topo: arr(p && p.pyramid && p.pyramid.topo),
      coracao: arr(p && p.pyramid && p.pyramid.coracao),
      fundo: arr(p && p.pyramid && p.pyramid.fundo)
    },
    prices: { 25: Number(prices[25] || prices["25"] || 0), 50: Number(prices[50] || prices["50"] || 0), 100: Number(prices[100] || prices["100"] || 0) },
    image: String((p && p.image) || ""),
    hidden: (p && p.hidden) === true
  };
}
async function loadProductsFromStore() {
  if (!db) return null;
  try {
    var meta = await getDoc(doc(db, "meta", "catalog"));
    if (!meta.exists() || !meta.data() || Number(meta.data().count) <= 0) return null;
    var snap = await getDocs(query(collection(db, "products"), orderBy("num", "asc")));
    var list = [];
    snap.forEach(function (d) {
      var p = normalizeProduct(d.data() || {});
      if (p.code && !p.hidden) list.push(p);
    });
    return list;
  } catch (e) {
    return null;
  }
}

/* ---------- headline editável (painel do administrador) ---------- */
/* A headline vive no Firestore (documento meta/hero) para o
   administrador poder editar título, texto, botão e foto pelo painel.
   Enquanto não houver documento, ou se o Firestore falhar, o site usa
   o que está escrito no HTML — a headline nunca some. */
async function loadHeroFromStore() {
  if (!db) return null;
  try {
    var snap = await getDoc(doc(db, "meta", "hero"));
    if (!snap.exists()) return null;
    var d = snap.data() || {};
    return {
      title: cleanStr(d.title, 200),
      gold: cleanStr(d.gold, 120),
      lead: cleanStr(d.lead, 500),
      btnText: cleanStr(d.btnText, 80),
      btnLink: cleanStr(d.btnLink, 300),
      image: String(d.image || "")
    };
  } catch (e) {
    return null;
  }
}

/* ---------- visitas do dia (painel do administrador) ---------- */
function todayKey() {
  var n = new Date();
  function pad(x) { return String(x).padStart(2, "0"); }
  return n.getFullYear() + "-" + pad(n.getMonth() + 1) + "-" + pad(n.getDate());
}
function recordVisit() {
  try {
    if (!db) return;
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem("sp-visit-counted")) return;
    setDoc(doc(db, "stats", "visits-" + todayKey()),
      { count: increment(1), date: todayKey() }, { merge: true })
      .then(function () {
        try { sessionStorage.setItem("sp-visit-counted", "1"); } catch (e) { /* ignora */ }
      })
      .catch(function () { /* o contador nunca trava o site */ });
  } catch (e) { /* ignora */ }
}

/* ---------- elementos do modal ---------- */
function $(id) { return document.getElementById(id); }
var overlay, authTitle, authBtn, authBtnLabel;
var viewLogin, viewComplete, viewAccount, authMsg, adminLink;
var tabSignin, tabSignup, signupFields, authForm, authEmail, authPassword,
    authName, authWhatsapp, authSubmit, forgotBtn, googleBtn, facebookBtn;
var completeForm, completeName, completeWhatsapp, completeAddress, completeEmailLine;
var accountForm, accountName, accountWhatsapp, accountAddress, accountEmailLine, signoutBtn;
var mode = "signin"; /* "signin" | "signup" */

function showMsg(text, kind) {
  if (!authMsg) return;
  authMsg.textContent = text || "";
  authMsg.className = "auth-msg" + (kind === "error" ? " auth-msg--error" : kind === "success" ? " auth-msg--success" : "");
}

function translateError(err) {
  var code = (err && err.code) || "";
  switch (code) {
    case "auth/invalid-email": return "Digite um e-mail válido.";
    case "auth/user-not-found":
    case "auth/invalid-credential": return "E-mail ou senha incorretos.";
    case "auth/wrong-password": return "Senha incorreta. Tente novamente ou use “Esqueci a senha”.";
    case "auth/email-already-in-use": return "Já existe uma conta com este e-mail. Tente entrar ou recuperar a senha.";
    case "auth/weak-password": return "A senha precisa ter pelo menos 6 caracteres.";
    case "auth/too-many-requests": return "Muitas tentativas. Aguarde alguns minutos e tente novamente.";
    case "auth/popup-closed-by-user": return "A janela de login foi fechada. Tente novamente.";
    case "auth/cancelled-popup-request": return "A janela de login foi interrompida. Tente novamente.";
    case "auth/popup-blocked": return "O navegador bloqueou a janela de login. Se você abriu o site dentro de outro aplicativo (WhatsApp, Instagram), abra no Safari ou no Chrome e tente novamente.";
    case "auth/account-exists-with-different-credential": return "Já existe uma conta com este e-mail usando outro método (Google ou e-mail). Entre com esse método.";
    case "auth/network-request-failed": return "Sem conexão. Verifique a internet e tente novamente.";
    case "auth/operation-not-allowed": return "Este método de login não está ativado. Fale com a SP Parfum.";
    case "auth/unauthorized-domain": return "Este site não está autorizado para login. Fale com a SP Parfum.";
    case "auth/operation-not-supported-in-this-environment": return "Este navegador não permite a janela de login. Abra o site no Safari ou no Chrome e tente novamente.";
    case "auth/web-storage-unsupported": return "O navegador está bloqueando o armazenamento do login. Ative os cookies e tente novamente.";
    case "auth/invalid-api-key": return "Configuração de login inválida. Fale com a SP Parfum.";
    case "auth/requires-recent-login": return "Por segurança, entre novamente e tente outra vez.";
    default: return "Não foi possível concluir. Tente novamente." + (code ? " (" + code + ")" : "");
  }
}

function setBusy(busy) {
  [authSubmit, googleBtn, facebookBtn, forgotBtn].forEach(function (el) {
    if (el) el.disabled = !!busy;
  });
}

function showView(view) {
  /* view: "login" | "complete" | "account" */
  if (viewLogin) viewLogin.hidden = view !== "login";
  if (viewComplete) viewComplete.hidden = view !== "complete";
  if (viewAccount) viewAccount.hidden = view !== "account";
  if (authTitle) {
    authTitle.textContent = view === "complete" ? "Complete seu cadastro"
      : view === "account" ? "Minha conta"
      : "Entrar";
  }
}

function openAuthModal(view) {
  if (!overlay) return;
  if (view === "account" && currentUser) {
    fillAccountForm();
    showView("account");
    loadOrders();
  } else if (view === "complete" && currentUser) {
    fillCompleteForm();
    showView("complete");
  } else {
    showView("login");
    setMode(currentUser ? "signin" : mode);
  }
  showMsg("");
  overlay.classList.add("open");
  document.body.style.overflow = "hidden";
  try {
    if (sessionStorage.getItem("sp-session-expired")) {
      sessionStorage.removeItem("sp-session-expired");
      showMsg("Sua sessão de 24 horas terminou. Entre novamente para continuar.", "error");
    }
  } catch (e) { /* ignora */ }
  var first = overlay.querySelector(".modal-close");
  if (first) first.focus();
}

function closeAuthModal() {
  if (!overlay) return;
  overlay.classList.remove("open");
  document.body.style.overflow = "";
}

function setMode(next) {
  mode = next === "signup" ? "signup" : "signin";
  var isSignup = mode === "signup";
  if (tabSignin) { tabSignin.classList.toggle("active", !isSignup); tabSignin.setAttribute("aria-selected", String(!isSignup)); }
  if (tabSignup) { tabSignup.classList.toggle("active", isSignup); tabSignup.setAttribute("aria-selected", String(isSignup)); }
  if (signupFields) signupFields.hidden = !isSignup;
  if (authSubmit) authSubmit.textContent = isSignup ? "Criar conta" : "Entrar";
  if (forgotBtn) forgotBtn.classList.toggle("is-hidden", isSignup);
  if (authPassword) authPassword.setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
  showMsg("");
}

/* ---------- perfil no Firestore ---------- */
async function loadProfile(user) {
  var base = { name: user.displayName || "", whatsapp: "", address: "", email: user.email || "" };
  try {
    var snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      var d = snap.data() || {};
      base = {
        name: cleanStr(d.name, 120),
        whatsapp: cleanStr(d.whatsapp, 40),
        address: cleanStr(d.address, 300),
        email: cleanStr(d.email, 120) || user.email || ""
      };
    }
  } catch (e) {
    /* Sem acesso ao perfil agora: segue com o básico e tenta de novo
       quando a pessoa abrir a conta. */
  }
  profile = base;
  profileComplete = !!(profile.name && profile.whatsapp);
  return profile;
}

async function saveProfile(fields) {
  if (!currentUser) throw new Error("not-signed-in");
  var data = {
    name: cleanStr(fields.name, 120),
    whatsapp: cleanStr(fields.whatsapp, 40),
    address: cleanStr(fields.address, 300),
    email: currentUser.email || "",
    updatedAt: serverTimestamp()
  };
  await setDoc(doc(db, "users", currentUser.uid), data, { merge: true });
  profile = { name: data.name, whatsapp: data.whatsapp, address: data.address, email: data.email };
  profileComplete = !!(profile.name && profile.whatsapp);
  updateAuthButton();
  notifyChange();
  return profile;
}

function fillCompleteForm() {
  if (completeEmailLine) completeEmailLine.textContent = profile ? profile.email : (currentUser ? currentUser.email || "" : "");
  if (completeName) completeName.value = profile ? profile.name : "";
  if (completeWhatsapp) completeWhatsapp.value = profile ? profile.whatsapp : "";
  if (completeAddress) completeAddress.value = profile ? profile.address : "";
}

/* ---------- histórico de pedidos (Meus pedidos) ---------- */
function escHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function brlAuth(v) {
  var n = Number(v) || 0;
  return "R$ " + n.toFixed(2).replace(".", ",");
}
function orderDate(d) {
  var date = null;
  if (d && typeof d.toDate === "function") { try { date = d.toDate(); } catch (e) { date = null; } }
  if (!date && d && typeof d === "number") date = new Date(d);
  if (!date || isNaN(date.getTime())) return "";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " · " + date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/* Grava um pedido no histórico da conta logada. O pedido chega como
   { items: [{code, size, qty, unitPrice}], total, address } — tudo
   vindo do carrinho (app.js). Validação leve: só o dono escreve na
   própria subcoleção (a regra do Firestore também garante isso). */
async function saveOrder(order) {
  if (!auth || !db || !currentUser) return false;
  try {
    var items = (order && Array.isArray(order.items) ? order.items : [])
      .filter(function (it) {
        return it && typeof it.code === "string" && [25, 50, 100].indexOf(Number(it.size)) !== -1 &&
          Number(it.qty) >= 1 && Number(it.qty) <= 99 && Number(it.unitPrice) >= 0;
      })
      .slice(0, 50)
      .map(function (it) {
        return {
          code: cleanStr(it.code, 10),
          size: Number(it.size),
          qty: Math.floor(Number(it.qty)),
          unitPrice: Number(it.unitPrice)
        };
      });
    if (items.length === 0) return false;
    var total = items.reduce(function (sum, it) { return sum + it.unitPrice * it.qty; }, 0);
    var data = {
      items: items,
      total: total,
      address: cleanStr(order && order.address, 300),
      channel: "whatsapp",
      /* Andamento do pedido (o administrador atualiza; o cliente vê
         em "Acompanhar pedido"). Todo pedido nasce como Recebido. */
      status: "Recebido",
      statusUpdatedAt: serverTimestamp(),
      /* Quem pediu (para o painel do administrador listar os pedidos
         sem precisar buscar o cadastro de cada cliente). */
      customerName: profile ? cleanStr(profile.name, 120) : "",
      customerEmail: currentUser.email || "",
      customerWhatsapp: profile ? cleanStr(profile.whatsapp, 40) : "",
      createdAt: serverTimestamp(),
      createdAtMs: Date.now()
    };
    /* O pedido fica na conta do cliente (users/{uid}/orders) e numa
       cópia global (orders/{id}) para o painel do administrador ler
       sem depender de consulta de grupo de coleção. Se a cópia
       falhar, o pedido do cliente já está salvo e o erro só é
       registrado — o checkout nunca trava por isso. */
    var orderRef = doc(collection(db, "users", currentUser.uid, "orders"));
    await setDoc(orderRef, data);
    try {
      var mirror = Object.assign({}, data, { uid: currentUser.uid });
      await setDoc(doc(db, "orders", orderRef.id), mirror);
    } catch (e) {
      console.warn("SP Parfum: pedido salvo na conta, mas a cópia do painel falhou.", e && e.code);
    }
    return true;
  } catch (e) {
    console.warn("SP Parfum: não foi possível registrar o pedido no histórico.", e && e.code);
    return false;
  }
}

/* Carrega os pedidos da conta (mais recentes primeiro) e mostra no
   "Minha conta": data, cada escolha com valor por unidade e total —
   e em "Acompanhar pedido" o andamento de cada um. */
var ordersEl = null;
var trackEl = null;
var STATUS_FLOW = ["Recebido", "Em preparo", "A caminho", "Entregue"];
function orderStatus(o) {
  var s = String((o && o.status) || "Recebido");
  if (STATUS_FLOW.indexOf(s) === -1 && s !== "Cancelado") s = "Recebido";
  return s;
}
function trackHTML(o) {
  var status = orderStatus(o);
  var dateLabel = orderDate(o.createdAt) || orderDate(o.createdAtMs) || "Pedido";
  var items = Array.isArray(o.items) ? o.items : [];
  var summary = items.map(function (it) {
    return escHtml(it.code) + " " + Number(it.size) + "ml ×" + Number(it.qty);
  }).join(", ");
  if (status === "Cancelado") {
    return '<article class="track-card"><header class="order-date">' + escHtml(dateLabel) +
      '</header><p class="track-summary">' + summary + '</p>' +
      '<p class="track-cancelled">Pedido cancelado</p></article>';
  }
  var currentIdx = STATUS_FLOW.indexOf(status);
  var steps = STATUS_FLOW.map(function (step, i) {
    var cls = i < currentIdx ? "done" : (i === currentIdx ? "current" : "");
    return '<li class="' + cls + '"><span class="track-dot"></span>' + escHtml(step) + '</li>';
  }).join("");
  return '<article class="track-card"><header class="order-date">' + escHtml(dateLabel) +
    '</header><p class="track-summary">' + summary + '</p>' +
    '<ol class="track-steps">' + steps + '</ol></article>';
}
async function loadOrders() {
  if (!ordersEl) ordersEl = $("auth-orders-list");
  if (!trackEl) trackEl = $("auth-track-list");
  if (!ordersEl && !trackEl) return;
  if (!auth || !db || !currentUser) {
    if (ordersEl) ordersEl.innerHTML = '<p class="orders-empty">Entre na sua conta para ver seus pedidos.</p>';
    if (trackEl) trackEl.innerHTML = '<p class="orders-empty">Entre na sua conta para acompanhar seus pedidos.</p>';
    return;
  }
  if (ordersEl) ordersEl.innerHTML = '<p class="orders-empty">Carregando seus pedidos…</p>';
  if (trackEl) trackEl.innerHTML = '<p class="orders-empty">Carregando…</p>';
  try {
    var snap = await getDocs(query(
      collection(db, "users", currentUser.uid, "orders"),
      orderBy("createdAt", "desc"), limit(20)
    ));
    var list = [];
    snap.forEach(function (d) { list.push(d.data() || {}); });
    if (list.length === 0) {
      if (ordersEl) ordersEl.innerHTML = '<p class="orders-empty">Você ainda não fez nenhum pedido por aqui. Seus pedidos vão aparecer aqui com data, produtos e valores.</p>';
      if (trackEl) trackEl.innerHTML = '<p class="orders-empty">Nenhum pedido em andamento. Quando você fizer um pedido, o andamento dele aparece aqui.</p>';
      return;
    }
    if (ordersEl) {
      ordersEl.innerHTML = list.map(function (o) {
        var items = Array.isArray(o.items) ? o.items : [];
        var dateLabel = orderDate(o.createdAt) || orderDate(o.createdAtMs) || "Pedido";
        var itemsHtml = items.map(function (it) {
          var sub = (Number(it.unitPrice) || 0) * (Number(it.qty) || 0);
          return '<div class="order-item"><span>' + escHtml(it.code) + ' · ' + Number(it.size) +
            'ml · ' + Number(it.qty) + 'x · ' + brlAuth(it.unitPrice) + ' cada</span>' +
            '<strong>' + brlAuth(sub) + '</strong></div>';
        }).join("");
        var addr = o.address ? '<p class="order-address">Entrega em: ' + escHtml(o.address) + '</p>' : "";
        return '<article class="order-card"><header class="order-date">' + escHtml(dateLabel) +
          '</header><p class="order-status">Status: <strong>' + escHtml(orderStatus(o)) + '</strong></p>' +
          itemsHtml +
          '<div class="order-total"><span>Total</span><strong>' + brlAuth(o.total) + '</strong></div>' +
          addr + '</article>';
      }).join("");
    }
    if (trackEl) trackEl.innerHTML = list.map(trackHTML).join("");
  } catch (e) {
    console.warn("SP Parfum: não foi possível carregar os pedidos.", e && e.code);
    if (ordersEl) ordersEl.innerHTML = '<p class="orders-empty">Não foi possível carregar seus pedidos agora. Tente novamente em instantes.</p>';
    if (trackEl) trackEl.innerHTML = '<p class="orders-empty">Não foi possível carregar o acompanhamento agora.</p>';
  }
}

function fillAccountForm() {
  if (accountEmailLine) accountEmailLine.textContent = profile ? profile.email : (currentUser ? currentUser.email || "" : "");
  if (accountName) accountName.value = profile ? profile.name : "";
  if (accountWhatsapp) accountWhatsapp.value = profile ? profile.whatsapp : "";
  if (accountAddress) accountAddress.value = profile ? profile.address : "";
}

function firstName() {
  if (profile && profile.name) return profile.name.trim().split(/\s+/)[0];
  return "";
}

function updateAuthButton() {
  if (!authBtnLabel) return;
  authBtnLabel.textContent = currentUser ? (firstName() || "Minha conta") : "Entrar";
  if (authBtn) authBtn.setAttribute("aria-label", currentUser ? "Ver minha conta" : "Entrar ou criar uma conta");
  updateAdminLink();
}

/* O botão do painel do administrador só aparece para o administrador. */
function updateAdminLink() {
  if (!adminLink) adminLink = $("auth-admin-link");
  if (!adminLink) return;
  adminLink.classList.toggle("is-hidden", !isAdminUser());
}

/* ---------- fluxos de login ---------- */
async function afterSignedIn(user, greeting) {
  markSessionStart();
  hideInAppBanner();
  await loadProfile(user);
  updateAuthButton();
  notifyChange();
  if (profileComplete) {
    openAuthModal("account");
    if (greeting) showMsg(greeting, "success");
  } else {
    openAuthModal("complete");
    showMsg("Falta só completar seu cadastro para não precisar digitar seus dados de novo.", "success");
  }
}

/* Login por janela popup (recomendação do Firebase quando o site não
   está no mesmo domínio do authDomain): o login por redirecionamento
   não funciona aqui porque o navegador separa o armazenamento do site
   (github.io) do armazenamento do auxiliar do Firebase
   (firebaseapp.com) — o retorno do redirect chega sem usuário e sem
   erro (getRedirectResult null). Na popup o resultado volta direto
   pela janela, sem depender desse armazenamento. Se a popup for
   bloqueada, cai para o redirecionamento. */
var POPUP_FALLBACK_CODES = ["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"];

async function signInWithProvider(provider) {
  try {
    var result = await signInWithPopup(auth, provider);
    await afterSignedIn(result.user, "Login feito! Bem-vindo(a) à SP Parfum.");
  } catch (err) {
    console.warn("SP Parfum: falha no login.", err && err.code);
    if (err && POPUP_FALLBACK_CODES.indexOf(err.code) !== -1) {
      try {
        await signInWithRedirect(auth, provider);
        return;
      } catch (redirectErr) {
        showMsg(translateError(redirectErr), "error");
        return;
      }
    }
    showMsg(translateError(err), "error");
  }
}

async function signInWithGoogle() {
  if (!auth) return;
  setBusy(true);
  showMsg("");
  try {
    await signInWithProvider(new GoogleAuthProvider());
  } finally {
    setBusy(false);
  }
}

async function signInWithFacebook() {
  if (!auth) return;
  setBusy(true);
  showMsg("");
  try {
    var provider = new FacebookAuthProvider();
    /* O Firebase pede sempre public_profile + email ao Facebook; a
       permissão "email" já foi ativada no aplicativo (Meta for
       Developers), por isso o diálogo é aceito. */
    await signInWithProvider(provider);
  } finally {
    setBusy(false);
  }
}

async function submitEmailForm(event) {
  event.preventDefault();
  if (!auth) return;
  var email = cleanStr(authEmail ? authEmail.value : "", 120);
  var password = authPassword ? authPassword.value : "";
  if (!email || email.indexOf("@") === -1) { showMsg("Digite um e-mail válido.", "error"); return; }
  if (!password || password.length < 6) { showMsg("A senha precisa ter pelo menos 6 caracteres.", "error"); return; }
  setBusy(true);
  showMsg("");
  try {
    if (mode === "signup") {
      var name = cleanStr(authName ? authName.value : "", 120);
      var whatsapp = cleanStr(authWhatsapp ? authWhatsapp.value : "", 40);
      if (!name) { showMsg("Digite seu nome.", "error"); return; }
      if (!whatsapp) { showMsg("Digite seu WhatsApp.", "error"); return; }
      var created = await createUserWithEmailAndPassword(auth, email, password);
      try { await updateProfile(created.user, { displayName: name }); } catch (e) { /* segue sem o nome no Auth */ }
      await saveProfile({ name: name, whatsapp: whatsapp, address: "" });
      updateAuthButton();
      notifyChange();
      openAuthModal("account");
      showMsg("Conta criada! Seus dados já ficam salvos para os próximos pedidos.", "success");
    } else {
      var signed = await signInWithEmailAndPassword(auth, email, password);
      await afterSignedIn(signed.user, "Login feito! Bem-vindo(a) de volta.");
    }
  } catch (err) {
    showMsg(translateError(err), "error");
  } finally {
    setBusy(false);
  }
}

async function forgotPassword() {
  if (!auth) return;
  var email = cleanStr(authEmail ? authEmail.value : "", 120);
  if (!email || email.indexOf("@") === -1) {
    showMsg("Digite seu e-mail no campo acima e toque em “Esqueci a senha”.", "error");
    if (authEmail) authEmail.focus();
    return;
  }
  setBusy(true);
  showMsg("");
  try {
    await sendPasswordResetEmail(auth, email);
    showMsg("Enviamos um link de recuperação para " + email + ". Confira sua caixa de entrada (e o spam).", "success");
  } catch (err) {
    showMsg(translateError(err), "error");
  } finally {
    setBusy(false);
  }
}

async function submitCompleteForm(event) {
  event.preventDefault();
  if (!auth || !currentUser) return;
  var name = cleanStr(completeName ? completeName.value : "", 120);
  var whatsapp = cleanStr(completeWhatsapp ? completeWhatsapp.value : "", 40);
  var address = cleanStr(completeAddress ? completeAddress.value : "", 300);
  if (!name) { showMsg("Digite seu nome.", "error"); return; }
  if (!whatsapp) { showMsg("Digite seu WhatsApp.", "error"); return; }
  setBusy(true);
  try {
    await saveProfile({ name: name, whatsapp: whatsapp, address: address });
    openAuthModal("account");
    showMsg("Cadastro completo! Seus dados já ficam salvos para os próximos pedidos.", "success");
  } catch (err) {
    showMsg(translateError(err), "error");
  } finally {
    setBusy(false);
  }
}

async function submitAccountForm(event) {
  event.preventDefault();
  if (!auth || !currentUser) return;
  var name = cleanStr(accountName ? accountName.value : "", 120);
  var whatsapp = cleanStr(accountWhatsapp ? accountWhatsapp.value : "", 40);
  var address = cleanStr(accountAddress ? accountAddress.value : "", 300);
  if (!name) { showMsg("Digite seu nome.", "error"); return; }
  if (!whatsapp) { showMsg("Digite seu WhatsApp.", "error"); return; }
  setBusy(true);
  try {
    await saveProfile({ name: name, whatsapp: whatsapp, address: address });
    showMsg("Dados atualizados!", "success");
  } catch (err) {
    showMsg(translateError(err), "error");
  } finally {
    setBusy(false);
  }
}

async function signOutUser() {
  if (!auth) return;
  clearSessionMark();
  try { await signOut(auth); } catch (e) { /* segue: o estado local já é limpo abaixo */ }
  currentUser = null;
  profile = null;
  profileComplete = false;
  updateAuthButton();
  notifyChange();
  setMode("signin");
  openAuthModal("login");
  showMsg("Você saiu da conta.", "success");
}

/* ---------- sessão de 24 horas ---------- */
/* O login fica salvo no navegador (persistência local do Firebase) e
   vale por 24 horas: entrou hoje, não precisa entrar de novo hoje.
   Depois de 24 horas o site sai da conta sozinho e pede o login outra
   vez. Só a data e hora do login ficam guardadas (localStorage), nada
   de senha ou dado pessoal. */
var SESSION_MS = 24 * 60 * 60 * 1000;
var SESSION_KEY = "sp-session-since";
function markSessionStart() {
  try { localStorage.setItem(SESSION_KEY, String(Date.now())); } catch (e) { /* sem armazenamento: a sessão vale até fechar a página */ }
}
function clearSessionMark() {
  try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignora */ }
}
function sessionExpired() {
  try {
    var since = Number(localStorage.getItem(SESSION_KEY) || 0);
    if (!since) { markSessionStart(); return false; }
    return (Date.now() - since) > SESSION_MS;
  } catch (e) { return false; }
}

/* ---------- aviso de navegador dentro de outro aplicativo ---------- */
/* Dentro do WhatsApp, Instagram ou Facebook o site abre num navegador
   interno que não guarda o login: cada abertura pede para entrar de
   novo, e o retorno do login do Facebook nem chega ao site. O aviso
   orienta a abrir no Safari (iPhone) ou no Chrome (Android), onde o
   login fica salvo por 24 horas. */
function isInAppBrowser() {
  var ua = (navigator.userAgent || "");
  if (/FBAN|FBAV|Instagram|WhatsApp|Line|Twitter|TikTok|GSA\//i.test(ua)) return true;
  if (/; wv\)/.test(ua)) return true;
  if (/iPhone|iPad|iPod/.test(ua) && /AppleWebKit/.test(ua) && !/Safari/.test(ua)) return true;
  return false;
}
function showInAppBanner() {
  if (!isInAppBrowser() || document.getElementById("inapp-banner")) return;
  var bar = document.createElement("div");
  bar.id = "inapp-banner";
  bar.setAttribute("role", "status");
  bar.style.cssText = "background:#C5A059;color:#04281c;font-size:14px;line-height:1.45;padding:12px 16px;text-align:center;position:relative;z-index:200;";
  bar.innerHTML = "Você está vendo o site dentro de outro aplicativo — aqui o login não fica salvo e você vai precisar entrar toda vez. Abra no Safari (iPhone) ou no Chrome (Android) para entrar uma vez e ficar logado por 24 horas. <button type=\"button\" id=\"inapp-banner-close\" aria-label=\"Fechar aviso\" style=\"background:none;border:none;font-size:18px;line-height:1;cursor:pointer;color:#04281c;margin-left:8px;\">×</button>";
  document.body.insertBefore(bar, document.body.firstChild);
  var close = document.getElementById("inapp-banner-close");
  if (close) close.addEventListener("click", function () { bar.remove(); });
}
function hideInAppBanner() {
  var bar = document.getElementById("inapp-banner");
  if (bar) bar.remove();
}

/* ---------- inicialização ---------- */
function wireUI() {
  overlay = $("auth-overlay");
  authTitle = $("auth-title");
  authBtn = $("auth-btn");
  authBtnLabel = $("auth-btn-label");
  viewLogin = $("auth-view-login");
  viewComplete = $("auth-view-complete");
  viewAccount = $("auth-view-account");
  authMsg = $("auth-msg");
  adminLink = $("auth-admin-link");
  tabSignin = $("auth-tab-signin");
  tabSignup = $("auth-tab-signup");
  signupFields = $("auth-signup-fields");
  authForm = $("auth-form");
  authEmail = $("auth-email");
  authPassword = $("auth-password");
  authName = $("auth-name");
  authWhatsapp = $("auth-whatsapp");
  authSubmit = $("auth-submit");
  forgotBtn = $("auth-forgot");
  googleBtn = $("auth-google");
  facebookBtn = $("auth-facebook");
  completeForm = $("auth-complete-form");
  completeName = $("auth-complete-name");
  completeWhatsapp = $("auth-complete-whatsapp");
  completeAddress = $("auth-complete-address");
  completeEmailLine = $("auth-complete-email");
  accountForm = $("auth-account-form");
  accountName = $("auth-account-name");
  accountWhatsapp = $("auth-account-whatsapp");
  accountAddress = $("auth-account-address");
  accountEmailLine = $("auth-account-email");
  signoutBtn = $("auth-signout");

  if (authBtn) {
    authBtn.addEventListener("click", function () {
      openAuthModal(currentUser ? "account" : "login");
    });
  }
  if (!overlay) return; /* sem modal nesta página: só o botão/state funcionam */

  var closeBtn = overlay.querySelector("[data-auth-close]");
  if (closeBtn) closeBtn.addEventListener("click", closeAuthModal);
  overlay.addEventListener("click", function (e) {
    if (e.target === overlay) closeAuthModal();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && overlay.classList.contains("open")) closeAuthModal();
  });
  if (tabSignin) tabSignin.addEventListener("click", function () { setMode("signin"); });
  if (tabSignup) tabSignup.addEventListener("click", function () { setMode("signup"); });
  if (authForm) authForm.addEventListener("submit", submitEmailForm);
  if (googleBtn) googleBtn.addEventListener("click", signInWithGoogle);
  if (facebookBtn) facebookBtn.addEventListener("click", signInWithFacebook);
  if (forgotBtn) forgotBtn.addEventListener("click", forgotPassword);
  if (completeForm) completeForm.addEventListener("submit", submitCompleteForm);
  if (accountForm) accountForm.addEventListener("submit", submitAccountForm);
  if (signoutBtn) signoutBtn.addEventListener("click", signOutUser);
}

try {
  if (!config) {
    console.warn("SP Parfum: firebase-config.js não carregou; login indisponível.");
  } else {
    var app = initializeApp(config);
    auth = getAuth(app);
    db = getFirestore(app);
    /* A sessão fica salva no navegador (persistência local): fechar e
       reabrir o site não pede o login de novo dentro das 24 horas. */
    setPersistence(auth, browserLocalPersistence).catch(function (e) {
      console.warn("SP Parfum: não foi possível salvar a sessão no navegador.", e && e.code);
    });
    onAuthStateChanged(auth, function (user) {
      currentUser = user;
      if (!user) {
        profile = null;
        profileComplete = false;
        updateAuthButton();
        notifyChange();
        return;
      }
      /* Sessão com mais de 24 horas: sai da conta sozinho e avisa na
         próxima vez que a janela de login abrir. */
      if (sessionExpired()) {
        try { sessionStorage.setItem("sp-session-expired", "1"); } catch (e) { /* ignora */ }
        clearSessionMark();
        signOut(auth).catch(function () { /* segue: o estado local já é limpo abaixo */ });
        currentUser = null;
        profile = null;
        profileComplete = false;
        updateAuthButton();
        notifyChange();
        return;
      }
      loadProfile(user).then(function () {
        updateAuthButton();
        notifyChange();
      });
    });
    /* Volta do login por redirecionamento (usado quando a janela de
       login não funciona no navegador, comum no iPhone): conclui o
       login e abre a conta ou o cadastro para completar. */
    getRedirectResult(auth).then(function (result) {
      if (result && result.user) {
        afterSignedIn(result.user, "Login feito! Bem-vindo(a) à SP Parfum.");
      }
    }).catch(function (err) {
      console.warn("SP Parfum: falha no retorno do login.", err && err.code);
      showMsg(translateError(err), "error");
    });
  }
} catch (e) {
  console.warn("SP Parfum: não foi possível iniciar o login.", e);
}

wireUI();
updateAuthButton();
showInAppBanner();
