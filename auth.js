/* SP Parfum — login e conta (Firebase Auth + Firestore).
   Módulo ES que carrega o SDK do Firebase via CDN (gstatic).
   Provedores ativos: Google, Facebook e E-mail/Senha (Facebook ativado
   no console do Firebase em 2026-12-04, app Meta "SP Parfum").
   Senhas nunca são guardadas pelo site: só o Firebase Auth as trata.
   Nenhum dado do usuário é escrito no localStorage por este arquivo
   (a persistência da sessão é a do próprio Firebase Auth). */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  FacebookAuthProvider,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
  onChange: function (cb) { if (typeof cb === "function") changeListeners.push(cb); }
};

function notifyChange() {
  changeListeners.forEach(function (cb) { try { cb(profile); } catch (e) { /* ignora */ } });
  window.dispatchEvent(new CustomEvent("spauth:change"));
}

function cleanStr(v, max) {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max || 200);
}

/* ---------- elementos do modal ---------- */
function $(id) { return document.getElementById(id); }
var overlay, authTitle, authBtn, authBtnLabel;
var viewLogin, viewComplete, viewAccount, authMsg;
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
    case "auth/popup-blocked": return "O navegador bloqueou a janela de login. Permita pop-ups para este site e tente novamente.";
    case "auth/account-exists-with-different-credential": return "Já existe uma conta com este e-mail usando outro método (Google ou e-mail). Entre com esse método.";
    case "auth/network-request-failed": return "Sem conexão. Verifique a internet e tente novamente.";
    case "auth/operation-not-allowed": return "Este método de login não está ativado. Fale com a SP Parfum.";
    case "auth/unauthorized-domain": return "Este site não está autorizado para login. Fale com a SP Parfum.";
    case "auth/operation-not-supported-in-this-environment": return "Este navegador não permite a janela de login. Tente em outro navegador.";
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
}

/* ---------- fluxos de login ---------- */
async function afterSignedIn(user, greeting) {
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

/* Login SEMPRE por redirecionamento (não por janela popup): no iPhone e
   nos navegadores dentro de aplicativos (WhatsApp, Instagram, Facebook)
   a popup abre como aba e o retorno dela nunca chega ao site — o
   Facebook autoriza, mas o site continua desconectado, sem erro algum.
   No redirecionamento o navegador volta para o site e o login é
   concluído ao carregar a página (getRedirectResult, no fim do arquivo).
   O carrinho sobrevive, pois já é guardado no localStorage. */
async function signInWithProvider(provider) {
  try {
    await signInWithRedirect(auth, provider);
  } catch (err) {
    console.warn("SP Parfum: falha no login.", err && err.code);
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
    onAuthStateChanged(auth, function (user) {
      currentUser = user;
      if (!user) {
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
    /* DIAGNÓSTICO TEMPORÁRIO — remover depois de descobrir por que o
       retorno do redirect não conclui o login. Mostra na página o que
       aconteceu no retorno, para poder ler sem abrir o console. */
    var DEBUG_KEY = "sp-parfum-auth-debug";
    function debugShow(rec) {
      var el = document.getElementById("auth-debug-banner");
      if (!el) {
        el = document.createElement("div");
        el.id = "auth-debug-banner";
        el.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:9999;background:#b00020;color:#fff;font:12px/1.5 monospace;padding:8px;white-space:pre-wrap;word-break:break-word;";
        if (document.body) document.body.appendChild(el);
      }
      if (el) el.textContent = "DIAGNOSTICO LOGIN: " + JSON.stringify(rec);
    }
    function debugRecord(patch) {
      var rec = {};
      try { rec = JSON.parse(localStorage.getItem(DEBUG_KEY) || "{}"); } catch (e) { rec = {}; }
      rec.time = new Date().toISOString();
      for (var k in patch) rec[k] = patch[k];
      try { localStorage.setItem(DEBUG_KEY, JSON.stringify(rec)); } catch (e) {}
      /* Mostra o banner só quando há um retorno de redirect para
         diagnosticar (não em visitas normais). */
      if (rec.stage !== "init" || (rec.pendingRedirect && rec.pendingRedirect.length)) debugShow(rec);
      return rec;
    }
    try {
      var prev = JSON.parse(localStorage.getItem(DEBUG_KEY) || "null");
      if (prev && prev.stage !== "init") debugShow(prev);
    } catch (e) {}
    var pendingKeys = [];
    try {
      for (var si = 0; si < sessionStorage.length; si++) {
        var sk = sessionStorage.key(si);
        if (/pendingRedirect/i.test(sk)) pendingKeys.push(sk + "=" + sessionStorage.getItem(sk));
      }
    } catch (e) { pendingKeys.push("sessionStorage indisponivel"); }
    debugRecord({ stage: "init", pendingRedirect: pendingKeys, gapi: typeof window.gapi });
    var redirectSettled = false;
    setTimeout(function () {
      if (!redirectSettled) debugRecord({ stage: "redirectTimeout", settled: false, note: "getRedirectResult nao respondeu em 12s (evento nao chegou)" });
    }, 12000);
    getRedirectResult(auth).then(function (result) {
      redirectSettled = true;
      debugRecord({ stage: "redirectResult", hasUser: !!(result && result.user), email: result && result.user ? result.user.email : null, provider: result && result.providerId });
      if (result && result.user) {
        afterSignedIn(result.user, "Login feito! Bem-vindo(a) à SP Parfum.");
      }
    }).catch(function (err) {
      redirectSettled = true;
      debugRecord({ stage: "redirectError", code: err && err.code, message: err && err.message });
      console.warn("SP Parfum: falha no retorno do login.", err && err.code);
      showMsg(translateError(err), "error");
    });
  }
} catch (e) {
  console.warn("SP Parfum: não foi possível iniciar o login.", e);
}

wireUI();
updateAuthButton();
