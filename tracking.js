/* SP Parfum — Meta Pixel + Google Analytics 4, somente após consentimento.
   Nenhum script de medição é carregado antes de a pessoa aceitar.
   Eventos enviados: visita, produto visto, busca, carrinho, início do
   pedido e clique no WhatsApp. Não enviamos nome, e-mail, telefone ou
   endereço do cliente para Meta/Google. */
(function () {
  "use strict";
  var config = window.SPTrackingConfig || {};
  var metaPixelId = String(config.metaPixelId || "").trim();
  var gaMeasurementId = String(config.gaMeasurementId || "").trim();
  var configured = Boolean(metaPixelId || gaMeasurementId);
  var CONSENT_KEY = "sp-tracking-consent-v1";
  var queue = [];
  var loaded = false;

  function consent() {
    try { return localStorage.getItem(CONSENT_KEY); } catch (e) { return null; }
  }
  function saveConsent(value) {
    try { localStorage.setItem(CONSENT_KEY, value); } catch (e) { /* ignora */ }
  }
  function loadScript(src) {
    var s = document.createElement("script");
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  }
  function loadMeta() {
    if (!metaPixelId || window.fbq) return;
    var fbq = window.fbq = function () {
      fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments);
    };
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    loadScript("https://connect.facebook.net/en_US/fbevents.js");
    fbq("init", metaPixelId);
    fbq("track", "PageView");
  }
  function loadGa() {
    if (!gaMeasurementId || window.__spGaLoaded) return;
    window.__spGaLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    loadScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(gaMeasurementId));
    window.gtag("js", new Date());
    window.gtag("config", gaMeasurementId, {
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: true
    });
  }
  function metaEvent(name, params) {
    if (!metaPixelId || !window.fbq) return;
    var map = {
      view_item: "ViewContent",
      add_to_cart: "AddToCart",
      begin_checkout: "InitiateCheckout",
      whatsapp_click: "Contact",
      search: "Search"
    };
    if (!map[name]) return;
    var data = {};
    if (params.currency) data.currency = params.currency;
    if (typeof params.value === "number") data.value = params.value;
    if (params.content_ids) data.content_ids = params.content_ids;
    if (params.content_type) data.content_type = params.content_type;
    if (params.content_name) data.content_name = params.content_name;
    if (params.content_category) data.content_category = params.content_category;
    if (params.search_term) data.search_string = params.search_term;
    window.fbq("track", map[name], data);
  }
  function send(name, params) {
    params = params || {};
    if (gaMeasurementId && window.gtag) window.gtag("event", name, params);
    metaEvent(name, params);
  }
  function loadAll() {
    if (loaded || !configured) return;
    loaded = true;
    loadMeta();
    loadGa();
    queue.splice(0).forEach(function (item) { send(item[0], item[1]); });
  }
  function track(name, params) {
    if (!configured || consent() === "declined") return;
    if (consent() === "accepted") {
      loadAll();
      send(name, params || {});
    } else {
      queue.push([name, params || {}]);
    }
  }
  function showBanner() {
    if (!configured || consent() || document.querySelector(".cookie-banner")) return;
    var banner = document.createElement("section");
    banner.className = "cookie-banner";
    banner.setAttribute("aria-label", "Aviso de cookies");
    banner.innerHTML =
      '<p>Usamos cookies de medição e publicidade para entender as visitas e melhorar nossos anúncios. ' +
      '<a href="privacidade.html">Saiba mais</a>.</p>' +
      '<div class="cookie-actions">' +
      '<button type="button" class="cookie-btn cookie-btn--ghost" data-cookie="declined">Recusar</button>' +
      '<button type="button" class="cookie-btn" data-cookie="accepted">Aceitar</button>' +
      '</div>';
    banner.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-cookie]");
      if (!btn) return;
      var choice = btn.getAttribute("data-cookie");
      saveConsent(choice);
      banner.remove();
      if (choice === "accepted") loadAll();
      else queue = [];
    });
    document.body.appendChild(banner);
  }
  function init() {
    if (!configured) return;
    if (consent() === "accepted") loadAll();
    else showBanner();
    document.addEventListener("click", function (e) {
      var link = e.target.closest('a[href*="wa.me/"]');
      if (link) track("whatsapp_click", { link_url: "https://wa.me/5585986392217" });
    }, true);
  }

  window.SPTracking = { track: track };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
