/* GeoCLIP Website – Frontend-Logik (ohne Build-Schritt) */
(function () {
  "use strict";

  var STORAGE_KEY = "geoclip.backendUrl";
  var REQUEST_TIMEOUT_MS = 180000; // 3 Minuten (schlafender Space + Modellstart)
  var WAKE_HINT_AFTER_MS = 8000;

  // ---------- DOM ----------
  var $ = function (id) { return document.getElementById(id); };
  var dropzone = $("dropzone");
  var dropzoneEmpty = $("dropzoneEmpty");
  var previewWrap = $("previewWrap");
  var previewImg = $("previewImg");
  var previewFallback = $("previewFallback");
  var fileInput = $("fileInput");
  var chooseBtn = $("chooseBtn");
  var pasteBtn = $("pasteBtn");
  var clearBtn = $("clearBtn");
  var fileMeta = $("fileMeta");
  var fileName = $("fileName");
  var analyzeBtn = $("analyzeBtn");
  var analyzeLabel = $("analyzeLabel");
  var statusEl = $("status");
  var resultsList = $("resultsList");
  var resultsEmpty = $("resultsEmpty");
  var resultsMeta = $("resultsMeta");
  var backendBtn = $("backendBtn");
  var backendDot = $("backendDot");
  var dialog = $("backendDialog");
  var backendInput = $("backendInput");
  var backendTestBtn = $("backendTestBtn");
  var backendSaveBtn = $("backendSaveBtn");
  var backendCancelBtn = $("backendCancelBtn");
  var backendTestResult = $("backendTestResult");
  var toastEl = $("toast");

  // ---------- State ----------
  var currentFile = null;
  var previewUrl = null;
  var busy = false;
  var map = null;
  var markers = [];
  var markerLayer = null;
  var toastTimer = null;

  // ---------- Backend-URL ----------
  function normalizeUrl(url) {
    url = (url || "").trim();
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    return url.replace(/\/+$/, "");
  }

  function getStoredUrl() {
    try { return normalizeUrl(localStorage.getItem(STORAGE_KEY) || ""); } catch (e) { return ""; }
  }

  function getConfigUrl() {
    var cfg = window.GEOCLIP_CONFIG || {};
    return normalizeUrl(cfg.apiUrl || "");
  }

  function getBackendUrl() {
    return getStoredUrl() || getConfigUrl();
  }

  function setStoredUrl(url) {
    try {
      if (url) localStorage.setItem(STORAGE_KEY, url);
      else localStorage.removeItem(STORAGE_KEY);
    } catch (e) { /* localStorage evtl. gesperrt */ }
  }

  function setDot(state) {
    backendDot.className = "status-dot" + (state ? " " + state : "");
  }

  // ---------- Hilfsfunktionen ----------
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function formatNumber(n, digits) {
    return Number(n).toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2200);
  }

  function setStatus(msg, type, withSpinner) {
    if (!msg) { statusEl.hidden = true; statusEl.innerHTML = ""; return; }
    statusEl.hidden = false;
    statusEl.className = "status " + (type || "info");
    statusEl.innerHTML = (withSpinner ? '<span class="spinner" aria-hidden="true"></span>' : "") +
      "<span>" + msg + "</span>";
  }

  function getTopK() {
    var checked = document.querySelector('input[name="topk"]:checked');
    var v = checked ? parseInt(checked.value, 10) : 5;
    return isNaN(v) ? 5 : v;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    options = options || {};
    options.signal = controller.signal;
    return fetch(url, options).finally(function () { clearTimeout(timer); });
  }

  // ---------- Bild-Eingabe ----------
  function isImageFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf("image/") === 0) return true;
    return /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i.test(file.name || "");
  }

  function isHeic(file) {
    return /heic|heif/i.test(file.type || "") || /\.(heic|heif)$/i.test(file.name || "");
  }

  function humanSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return formatNumber(bytes / 1024, 0) + " KB";
    return formatNumber(bytes / (1024 * 1024), 1) + " MB";
  }

  function setImage(file) {
    if (!isImageFile(file)) {
      setStatus("Das ist kein Bild. Bitte ein Foto (JPG, PNG, WEBP oder HEIC) einfügen.", "error");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setStatus("Das Bild ist zu groß (maximal 25 MB).", "error");
      return;
    }
    currentFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);

    dropzoneEmpty.hidden = true;
    previewWrap.hidden = false;
    previewFallback.hidden = true;
    previewImg.hidden = false;
    previewImg.src = previewUrl;
    dropzone.classList.add("has-image");

    fileMeta.hidden = false;
    fileName.textContent = (file.name || "Eingefügtes Bild") + " · " + humanSize(file.size);
    analyzeBtn.disabled = busy;
    setStatus("Bild geladen. Klicke auf „Standort schätzen“.", "info");
  }

  previewImg.addEventListener("error", function () {
    if (!currentFile) return;
    previewImg.hidden = true;
    previewFallback.hidden = false;
    $("previewFallbackText").textContent = isHeic(currentFile)
      ? "HEIC-Vorschau wird von diesem Browser nicht angezeigt – das Foto wird trotzdem analysiert."
      : "Vorschau nicht möglich – das Bild wird trotzdem analysiert.";
  });

  function clearImage() {
    currentFile = null;
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    previewImg.removeAttribute("src");
    previewWrap.hidden = true;
    dropzoneEmpty.hidden = false;
    dropzone.classList.remove("has-image");
    fileMeta.hidden = true;
    fileInput.value = "";
    analyzeBtn.disabled = true;
    setStatus("");
  }

  chooseBtn.addEventListener("click", function () { fileInput.click(); });
  dropzone.addEventListener("click", function () { if (!currentFile) fileInput.click(); });
  dropzone.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && !currentFile) { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener("change", function () {
    if (fileInput.files && fileInput.files[0]) setImage(fileInput.files[0]);
  });
  clearBtn.addEventListener("click", function (e) { e.stopPropagation(); clearImage(); });

  // Drag & Drop (auf der ganzen Seite abfangen, damit der Browser das Bild nicht öffnet)
  ["dragenter", "dragover"].forEach(function (evt) {
    window.addEventListener(evt, function (e) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      dropzone.classList.add("dragover");
    });
  });
  ["dragleave", "dragend"].forEach(function (evt) {
    window.addEventListener(evt, function (e) {
      if (evt === "dragleave" && e.relatedTarget) return;
      dropzone.classList.remove("dragover");
    });
  });
  window.addEventListener("drop", function (e) {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    var dt = e.dataTransfer;
    if (!dt) return;
    if (dt.files && dt.files.length) { setImage(dt.files[0]); return; }
    var url = dt.getData("text/uri-list") || dt.getData("text/plain");
    if (url && /^https?:/i.test(url)) loadImageFromUrl(url);
  });

  function loadImageFromUrl(url) {
    setStatus("Bild wird von der Webadresse geladen …", "info", true);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.blob();
    }).then(function (blob) {
      var name = (url.split("/").pop() || "bild").split("?")[0];
      setImage(new File([blob], name, { type: blob.type }));
    }).catch(function () {
      setStatus("Das Bild konnte nicht von dieser Webadresse geladen werden. Bitte speichere es und wähle die Datei aus.", "error");
    });
  }

  // Zwischenablage: Strg+V / Cmd+V überall auf der Seite
  window.addEventListener("paste", function (e) {
    if (dialog.open) return;
    var cd = e.clipboardData;
    if (!cd) return;
    var items = cd.items || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === "file") {
        var f = items[i].getAsFile();
        if (f && isImageFile(f)) { e.preventDefault(); setImage(f); return; }
      }
    }
    if (cd.files && cd.files.length && isImageFile(cd.files[0])) {
      e.preventDefault();
      setImage(cd.files[0]);
    }
  });

  // Button „Aus Zwischenablage einfügen“
  pasteBtn.addEventListener("click", async function () {
    if (!navigator.clipboard || !navigator.clipboard.read) {
      setStatus("Dein Browser erlaubt das Lesen der Zwischenablage per Button nicht. Drücke einfach <strong>Strg+V</strong> (am Mac <strong>⌘+V</strong>).", "warn");
      return;
    }
    try {
      var items = await navigator.clipboard.read();
      for (var i = 0; i < items.length; i++) {
        var types = items[i].types || [];
        for (var j = 0; j < types.length; j++) {
          if (types[j].indexOf("image/") === 0) {
            var blob = await items[i].getType(types[j]);
            var ext = types[j].split("/")[1] || "png";
            setImage(new File([blob], "zwischenablage." + ext, { type: types[j] }));
            return;
          }
        }
      }
      setStatus("In der Zwischenablage ist kein Bild. Kopiere zuerst ein Bild oder einen Screenshot.", "warn");
    } catch (err) {
      setStatus("Kein Zugriff auf die Zwischenablage. Drücke einfach <strong>Strg+V</strong> (am Mac <strong>⌘+V</strong>), um das Bild einzufügen.", "warn");
    }
  });

  // ---------- Karte ----------
  function initMap() {
    if (typeof L === "undefined") {
      $("map").innerHTML = '<p style="padding:16px;color:#98a2b8">Die Karte konnte nicht geladen werden (Leaflet nicht erreichbar).</p>';
      return;
    }
    map = L.map("map", { worldCopyJump: true, scrollWheelZoom: true }).setView([25, 5], 2);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende'
    }).addTo(map);
    markerLayer = L.layerGroup().addTo(map);
  }

  function makeIcon(rank) {
    var top = rank === 1;
    var size = top ? 36 : 30;
    return L.divIcon({
      className: "",
      html: '<div class="pin' + (top ? " top" : "") + '"><span>' + rank + "</span></div>",
      iconSize: [size, size],
      iconAnchor: [size / 2, size],
      popupAnchor: [0, -size + 2]
    });
  }

  function popupHtml(p) {
    var coords = p.lat.toFixed(6) + ", " + p.lon.toFixed(6);
    return "<strong>#" + p.rank + (p.place ? " · " + escapeHtml(p.place) : "") + "</strong><br>" +
      escapeHtml(coords) + "<br>" +
      "Wahrscheinlichkeit: " + formatNumber(p.probability_percent, 2) + " %<br>" +
      '<a href="' + escapeHtml(p.maps_url) + '" target="_blank" rel="noopener">Google Maps</a> · ' +
      '<a href="' + escapeHtml(p.streetview_url) + '" target="_blank" rel="noopener">Street View</a> · ' +
      '<a href="' + escapeHtml(p.osm_url) + '" target="_blank" rel="noopener">OpenStreetMap</a>';
  }

  function showOnMap(predictions) {
    if (!map) return;
    markerLayer.clearLayers();
    markers = [];
    var bounds = [];
    predictions.forEach(function (p) {
      var m = L.marker([p.lat, p.lon], { icon: makeIcon(p.rank), title: "#" + p.rank, zIndexOffset: 1000 - p.rank });
      m.bindPopup(popupHtml(p));
      m.on("click", function () { highlightCard(p.rank); });
      markerLayer.addLayer(m);
      markers[p.rank] = m;
      bounds.push([p.lat, p.lon]);
    });
    setTimeout(function () { map.invalidateSize(); }, 50);
    if (bounds.length === 1) map.setView(bounds[0], 10);
    else if (bounds.length > 1) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
  }

  function highlightCard(rank) {
    var cards = resultsList.querySelectorAll(".result");
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle("active", parseInt(cards[i].dataset.rank, 10) === rank);
    }
  }

  function flyTo(rank) {
    var m = markers[rank];
    if (!map || !m) return;
    highlightCard(rank);
    map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 11), { duration: 0.8 });
    setTimeout(function () { m.openPopup(); }, 850);
    if (window.innerWidth <= 960) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---------- Ergebnisse ----------
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Koordinaten kopiert: " + text);
    } catch (e) {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); toast("Koordinaten kopiert: " + text); }
      catch (e2) { toast("Kopieren nicht möglich"); }
      document.body.removeChild(ta);
    }
  }

  function renderResults(data) {
    var preds = (data && data.predictions) || [];
    resultsList.innerHTML = "";
    if (!preds.length) {
      resultsEmpty.hidden = false;
      resultsMeta.textContent = "";
      return;
    }
    resultsEmpty.hidden = true;
    var maxProb = Math.max.apply(null, preds.map(function (p) { return p.probability_percent || 0; })) || 1;

    preds.forEach(function (p) {
      p.lat = Number(p.lat);
      p.lon = Number(p.lon);
      var coords = p.lat.toFixed(6) + ", " + p.lon.toFixed(6);
      var li = document.createElement("li");
      li.className = "result";
      li.dataset.rank = p.rank;
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-label", "Vorschlag " + p.rank + " auf der Karte zeigen");
      var width = Math.max(3, Math.round(((p.probability_percent || 0) / maxProb) * 100));
      li.innerHTML =
        '<div class="result-top">' +
          '<span class="rank-badge">' + p.rank + "</span>" +
          '<span class="place' + (p.place ? "" : " unknown") + '">' +
            (p.place ? escapeHtml(p.place) : "Ort unbekannt") + "</span>" +
        "</div>" +
        '<div class="coords-row">' +
          '<span class="coords">' + escapeHtml(coords) + "</span>" +
          '<button type="button" class="btn btn-secondary copy-btn" data-copy="' + escapeHtml(coords) + '">⧉ Kopieren</button>' +
        "</div>" +
        '<div class="prob-row">' +
          '<span>' + formatNumber(p.probability_percent || 0, 2) + " %</span>" +
          '<span class="prob-bar"><span class="prob-fill" style="width:' + width + '%"></span></span>' +
        "</div>" +
        '<div class="links">' +
          '<a href="' + escapeHtml(p.maps_url) + '" target="_blank" rel="noopener">Google Maps</a>' +
          '<a href="' + escapeHtml(p.streetview_url) + '" target="_blank" rel="noopener">Street View</a>' +
          '<a href="' + escapeHtml(p.osm_url) + '" target="_blank" rel="noopener">OpenStreetMap</a>' +
        "</div>";
      li.addEventListener("click", function (e) {
        if (e.target.closest("a") || e.target.closest("button")) return;
        flyTo(p.rank);
      });
      li.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flyTo(p.rank); }
      });
      resultsList.appendChild(li);
    });

    resultsList.querySelectorAll("[data-copy]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        copyText(btn.getAttribute("data-copy"));
      });
    });

    showOnMap(preds);
    var meta = preds.length + " Vorschläge";
    if (typeof data.inference_ms === "number") meta += " · Rechenzeit " + formatNumber(data.inference_ms / 1000, 1) + " s";
    resultsMeta.textContent = meta;
  }

  // ---------- Analyse ----------
  function setBusy(state) {
    busy = state;
    analyzeBtn.disabled = state || !currentFile;
    analyzeLabel.innerHTML = state ? '<span class="spinner" aria-hidden="true"></span> Wird analysiert …' : "Standort schätzen";
  }

  async function analyze() {
    if (!currentFile || busy) return;
    var base = getBackendUrl();
    if (!base) {
      setStatus("Es ist noch keine Backend-URL eingetragen. Bitte trage die URL deines Hugging Face Space ein.", "warn");
      openBackendDialog(true);
      return;
    }

    var topK = getTopK();
    var form = new FormData();
    var uploadName = currentFile.name || "bild.jpg";
    form.append("file", currentFile, uploadName);
    form.append("top_k", String(topK));
    form.append("reverse_geocode", "true");

    setBusy(true);
    setDot("wait");
    var started = Date.now();
    setStatus("Bild wird an das Backend gesendet und analysiert …", "info", true);
    var hintTimer = setTimeout(function () {
      setStatus("Das dauert etwas länger. Ein kostenloser Hugging-Face-Space, der eingeschlafen ist, braucht beim ersten Aufruf oft <strong>20–40 Sekunden</strong> zum Aufwachen. Beim ersten Start nach dem Bauen kann das Laden des Modells auch 1–2 Minuten dauern.", "warn", true);
    }, WAKE_HINT_AFTER_MS);

    try {
      var resp = await fetchWithTimeout(base + "/predict", { method: "POST", body: form }, REQUEST_TIMEOUT_MS);
      var text = await resp.text();
      var data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }

      if (!resp.ok) {
        var detail = data && data.detail ? (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail)) : "";
        if (resp.status === 503 || resp.status === 502 || resp.status === 504) {
          throw new Error("Das Backend ist gerade nicht erreichbar (HTTP " + resp.status + "). Falls der Space noch gebaut wird oder schläft, warte kurz und versuche es erneut.");
        }
        throw new Error("Fehler vom Backend (HTTP " + resp.status + ")" + (detail ? ": " + detail : ""));
      }
      if (!data || !Array.isArray(data.predictions)) {
        throw new Error("Unerwartete Antwort vom Backend. Prüfe, ob die Backend-URL wirklich zu deinem GeoCLIP-Space gehört.");
      }
      renderResults(data);
      var secs = (Date.now() - started) / 1000;
      setStatus("Fertig! " + data.predictions.length + " Standortvorschläge in " + formatNumber(secs, 1) + " s.", "success");
      setDot("ok");
    } catch (err) {
      setDot("bad");
      if (err && err.name === "AbortError") {
        setStatus("Zeitüberschreitung: Das Backend hat nach 3 Minuten nicht geantwortet. Prüfe im Hugging-Face-Space die Logs und versuche es erneut.", "error");
      } else if (err instanceof TypeError) {
        setStatus("Keine Verbindung zum Backend (<code>" + escapeHtml(base) + "</code>). Mögliche Gründe: falsche URL, der Space ist noch im Bau, pausiert oder privat. Prüfe die URL über „Backend-URL ändern“ → „Verbindung testen“.", "error");
      } else {
        setStatus(escapeHtml(err && err.message ? err.message : String(err)), "error");
      }
    } finally {
      clearTimeout(hintTimer);
      setBusy(false);
    }
  }

  analyzeBtn.addEventListener("click", analyze);

  // ---------- Backend-Dialog ----------
  function openBackendDialog(firstVisit) {
    backendInput.value = getBackendUrl();
    backendTestResult.hidden = true;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    if (firstVisit) {
      backendTestResult.hidden = false;
      backendTestResult.className = "test-result wait";
      backendTestResult.textContent = "Willkommen! Bitte trage einmal die URL deines Hugging Face Space ein.";
    }
    setTimeout(function () { backendInput.focus(); }, 50);
  }

  function closeBackendDialog() {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function showTestResult(msg, cls) {
    backendTestResult.hidden = false;
    backendTestResult.className = "test-result " + cls;
    backendTestResult.innerHTML = msg;
  }

  async function testBackend(url) {
    url = normalizeUrl(url);
    if (!url) { showTestResult("Bitte zuerst eine URL eintragen.", "bad"); return false; }
    backendTestBtn.disabled = true;
    showTestResult("Verbindung wird getestet …", "wait");
    try {
      var resp = await fetchWithTimeout(url + "/health", { method: "GET" }, 60000);
      var data = null;
      try { data = await resp.json(); } catch (e) { data = null; }
      if (resp.ok && data && data.status === "ok") {
        if (data.ready) showTestResult("✅ Verbindung erfolgreich – GeoCLIP ist bereit.", "ok");
        else showTestResult("✅ Backend erreichbar – das Modell wird noch geladen. Bitte gleich noch einmal testen.", "wait");
        setDot("ok");
        return true;
      }
      showTestResult("Antwort erhalten (HTTP " + resp.status + "), aber das ist kein GeoCLIP-Backend. Stimmt die URL?", "bad");
      setDot("bad");
      return false;
    } catch (err) {
      showTestResult("❌ Keine Verbindung. Prüfe die URL und ob der Space läuft (Status „Running“). Ein schlafender Space kann 20–40 Sekunden zum Aufwachen brauchen.", "bad");
      setDot("bad");
      return false;
    } finally {
      backendTestBtn.disabled = false;
    }
  }

  backendBtn.addEventListener("click", function () { openBackendDialog(false); });
  backendTestBtn.addEventListener("click", function () { testBackend(backendInput.value); });
  backendCancelBtn.addEventListener("click", closeBackendDialog);
  backendSaveBtn.addEventListener("click", function () {
    var url = normalizeUrl(backendInput.value);
    if (!url) {
      setStoredUrl("");
    } else {
      setStoredUrl(url);
    }
    closeBackendDialog();
    var active = getBackendUrl();
    if (active) {
      toast("Backend-URL gespeichert");
      checkHealthQuietly();
    } else {
      setDot("");
      setStatus("Keine Backend-URL eingetragen.", "warn");
    }
  });
  backendInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); backendSaveBtn.click(); }
  });

  async function checkHealthQuietly() {
    var base = getBackendUrl();
    if (!base) { setDot(""); return; }
    setDot("wait");
    try {
      var resp = await fetchWithTimeout(base + "/health", { method: "GET" }, 60000);
      var data = await resp.json();
      setDot(resp.ok && data && data.status === "ok" ? "ok" : "bad");
    } catch (e) {
      setDot("bad");
    }
  }

  // ---------- Start ----------
  initMap();
  if (!getBackendUrl()) {
    setTimeout(function () { openBackendDialog(true); }, 300);
  } else {
    checkHealthQuietly();
  }
})();
