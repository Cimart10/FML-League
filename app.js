// FANTA MONTI LATTARI — Codice JS completo v5 (Permessi Admin blindati, Banner/Logo Home, Reset colore #2ea063, Passa admin)
// FANTA MONTI LATTARI — Codice JS completo aggiornato (Admin nascosto agli allenatori + bottone "Passa admin" in Home)
// ============================================================================
// CONFIGURAZIONE FIREBASE (MODIFICA QUI)
// ============================================================================
// 1. Incolla qui i dati della tua app Web Firebase (Impostazioni progetto -> Le tue app).
//    Se lasci `apiKey: ""` o `projectId: ""`, l'app usera solo il salvataggio locale.
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDYdT2uscU-P6fyYtTWCkdskTGjhSEq-Hc",
  authDomain: "fml-league.firebaseapp.com",
  projectId: "fml-league",
  storageBucket: "fml-league.firebasestorage.app",
  messagingSenderId: "351639587291",
  appId: "1:351639587291:web:cfdbd307d0dc5b5a0afffe",
  measurementId: "G-QR8CE3WR0R"
};

// Percorso documento condiviso della lega su Firestore
const FIRESTORE_LEAGUE_COLLECTION = "fml_leagues";
const FIRESTORE_LEAGUE_DOC_ID = "fanta-monti-lattari";

const ADMIN_SESSION_KEY = "fml_admin_unlocked_v11";
const ADMIN_ACCESS_LOG_KEY = "fml_admin_access_logs_v1";
// ============================================================================

let _db = null;
let _leagueDocRef = null;
let _storage = null;
let _isApplyingRemoteState = false;
let _remoteSaveTimer = null;

let _storageUnavailable = false;

async function uploadImageToStorage(file, folderPath = "images") {
  if (!file) return "";
  if (_storageUnavailable) {
    return await readFileAsDataUrl(file);
  }
  try {
    if (
      hasValidFirebaseConfig() &&
      window.firebase &&
      typeof window.firebase.storage === "function"
    ) {
      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      if (!_storage) {
        _storage = firebase.storage();
      }
      const safeName = String(file.name || "image")
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(0, 80);
      const storageRef = _storage.ref().child(`fml/${folderPath}/${Date.now()}_${safeName}`);
      const snap = await storageRef.put(file);
      return await snap.ref.getDownloadURL();
    }
  } catch (err) {
    const code = String(err?.code || "");
    const msg = String(err?.message || "");
    if (code === "storage/unknown" || msg.includes("404")) {
      _storageUnavailable = true;
    }
    return await readFileAsDataUrl(file);
  }
  return await readFileAsDataUrl(file);
}

function hasValidFirebaseConfig() {
  return Boolean(
    FIREBASE_CONFIG &&
    typeof FIREBASE_CONFIG.apiKey === "string" &&
    FIREBASE_CONFIG.apiKey.trim() &&
    typeof FIREBASE_CONFIG.projectId === "string" &&
    FIREBASE_CONFIG.projectId.trim()
  );
}

function isAdminUnlocked() {
  try {
    return sessionStorage.getItem(ADMIN_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function setAdminUnlocked(val) {
  try {
    if (val) sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
    else sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch {}
}

function ensureSyncStatusBadge() {
  let badge = document.getElementById("firebaseSyncBadge");
  if (!badge) {
    const roleBadge = document.getElementById("roleBadge");
    badge = document.createElement("span");
    badge.id = "firebaseSyncBadge";
    badge.className = "tag-pill";
    badge.style.marginLeft = "8px";
    if (roleBadge && roleBadge.parentNode) {
      roleBadge.insertAdjacentElement("afterend", badge);
    }
  }
  return badge;
}

function updateSyncBadge(text, isLive) {
  const badge = ensureSyncStatusBadge();
  if (!badge) return;
  badge.textContent = text;
  badge.style.borderColor = isLive ? "#2ecc71" : "";
  badge.style.color = isLive ? "#2ecc71" : "";
}

// --- PRESENZA ONLINE / OFFLINE (PALLINO VERDE / ROSSO) ---
const FML_PRESENCE_SESSION_KEY = "fml_presence_session_v1";
const PRESENCE_ONLINE_THRESHOLD_MS = 60000;
const PRESENCE_HEARTBEAT_MS = 20000;
let _presenceUnsubscribe = null;
let _presenceHeartbeatTimer = null;
let _presenceUiRefreshTimer = null;

function getOrCreatePresenceSessionId() {
  try {
    let sid = sessionStorage.getItem(FML_PRESENCE_SESSION_KEY);
    if (!sid) {
      sid = "sess_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 9);
      sessionStorage.setItem(FML_PRESENCE_SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return "sess_fallback";
  }
}

function getCurrentPresenceIdentity() {
  const dev = typeof getLocalDeviceParticipant === "function" ? getLocalDeviceParticipant() : null;
  const matched = typeof findMatchedParticipant === "function" ? findMatchedParticipant(dev) : null;
  const name = (matched?.name || dev?.name || (state?.role === "admin" ? "Admin" : "Allenatore")).trim();
  const normName = name.toLowerCase();
  const participantId = matched?.id || dev?.participantId || "";
  const teamId =
    (typeof getAssignedTeamForParticipant === "function" ? getAssignedTeamForParticipant(matched, dev) : "") ||
    dev?.teamId ||
    activeOpTeamId ||
    "";
  return {
    sessionId: getOrCreatePresenceSessionId(),
    participantId: String(participantId || ""),
    name,
    normName,
    teamId: String(teamId || ""),
    role: state?.role || "allenatore",
    lastSeen: Date.now()
  };
}

function writePresenceHeartbeat() {
  const info = getCurrentPresenceIdentity();
  if (!state || typeof state !== "object") return;
  state.presenceMap = state.presenceMap && typeof state.presenceMap === "object" ? state.presenceMap : {};
  state.presenceMap[info.sessionId] = info;

  if (_leagueDocRef && hasValidFirebaseConfig()) {
    try {
      _leagueDocRef
        .collection("presence")
        .doc(info.sessionId)
        .set(info, { merge: true })
        .catch(() => {});
    } catch {}
  }
}

function isParticipantOnline(p, idx) {
  const now = Date.now();
  const pId = String(p?.id || "");
  const pName = String(p?.name || "").trim().toLowerCase();
  const pTeam = String(p?.teamId || (typeof getAssignedTeamForParticipant === "function" ? getAssignedTeamForParticipant(p, null) : "") || "");

  const allRecords = [];
  if (state?.presenceMap && typeof state.presenceMap === "object") {
    Object.values(state.presenceMap).forEach((rec) => {
      if (rec) allRecords.push(rec);
    });
  }
  if (typeof _remotePresenceMap === "object" && _remotePresenceMap) {
    Object.values(_remotePresenceMap).forEach((rec) => {
      if (rec) allRecords.push(rec);
    });
  }

  for (const rec of allRecords) {
    const lastSeen = Number(rec.lastSeen || 0);
    if (!lastSeen || now - lastSeen > PRESENCE_ONLINE_THRESHOLD_MS) continue;
    if (pId && rec.participantId && String(rec.participantId) === pId) return true;
    if (pName && rec.normName && String(rec.normName) === pName) return true;
    if (pName && rec.name && String(rec.name).trim().toLowerCase() === pName) return true;
    if (!pId && pTeam && rec.teamId && String(rec.teamId) === pTeam && rec.role !== "admin") return true;
  }

  // Fallback per sessione locale attiva se non ancora su Firestore
  const me = getCurrentPresenceIdentity();
  if (now - Number(me.lastSeen || 0) <= PRESENCE_ONLINE_THRESHOLD_MS) {
    if (pId && me.participantId && pId === me.participantId) return true;
    if (pName && me.normName && pName === me.normName) return true;
  }
  return false;
}

let _remotePresenceMap = {};

function renderPresenceDotHtml(online) {
  const color = online ? "#2ecc71" : "#e74c3c";
  const label = online ? "Online" : "Offline";
  return `<span title="${label}" aria-label="${label}" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${color};box-shadow:0 0 6px ${color};flex:0 0 10px;"></span>`;
}

function initPresenceTracking() {
  writePresenceHeartbeat();
  if (_presenceHeartbeatTimer) clearInterval(_presenceHeartbeatTimer);
  _presenceHeartbeatTimer = setInterval(() => {
    writePresenceHeartbeat();
  }, PRESENCE_HEARTBEAT_MS);

  if (_presenceUiRefreshTimer) clearInterval(_presenceUiRefreshTimer);
  _presenceUiRefreshTimer = setInterval(() => {
    if (typeof renderParticipantsRoles === "function") {
      renderParticipantsRoles();
    }
  }, 15000);

  if (!window.__fmlPresenceListenersBound) {
    window.__fmlPresenceListenersBound = true;
    const bump = () => {
      writePresenceHeartbeat();
      if (typeof renderParticipantsRoles === "function") renderParticipantsRoles();
    };
    window.addEventListener("focus", bump);
    window.addEventListener("beforeunload", () => {
      const info = getCurrentPresenceIdentity();
      info.lastSeen = 0;
      if (state?.presenceMap) state.presenceMap[info.sessionId] = info;
      if (_leagueDocRef && hasValidFirebaseConfig()) {
        try {
          _leagueDocRef.collection("presence").doc(info.sessionId).set({ lastSeen: 0 }, { merge: true }).catch(() => {});
        } catch {}
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") bump();
    });
  }

  if (_leagueDocRef && hasValidFirebaseConfig() && !_presenceUnsubscribe) {
    try {
      _presenceUnsubscribe = _leagueDocRef.collection("presence").onSnapshot(
        (snap) => {
          const nextMap = {};
          snap.forEach((doc) => {
            nextMap[doc.id] = doc.data() || {};
          });
          _remotePresenceMap = nextMap;
          if (typeof renderParticipantsRoles === "function") {
            renderParticipantsRoles();
          }
        },
        () => {}
      );
    } catch {}
  }
}

function mergeRemotePayload(parsed) {
  const merged = { ...structuredClone(DEFAULT_STATE), ...(parsed || {}) };
  if (!Array.isArray(parsed?.rosaList) && !Array.isArray(parsed?.under21List) && Array.isArray(parsed?.playersList)) {
    merged.under21List = parsed.playersList.filter((p) => Number(p.age) <= 21);
    merged.rosaList = parsed.playersList.filter((p) => Number(p.age) > 21);
  }
  merged.rosaList = Array.isArray(merged.rosaList) ? merged.rosaList : structuredClone(SEED_ROSA);
  merged.under21List = Array.isArray(merged.under21List) ? merged.under21List : structuredClone(SEED_U21);
  merged.playersList = [...merged.rosaList, ...merged.under21List];
  merged.ledgerEntries = Array.isArray(merged.ledgerEntries) ? merged.ledgerEntries : [];
  merged.trainingRequests = Array.isArray(merged.trainingRequests) ? merged.trainingRequests : [];
  merged.submissions = Array.isArray(merged.submissions) ? merged.submissions : [];
  merged.accessRequests = Array.isArray(merged.accessRequests) ? merged.accessRequests : [];
  merged.adminUnlockRequests = Array.isArray(merged.adminUnlockRequests) ? merged.adminUnlockRequests : [];
  merged.adminAccessLogs = Array.isArray(merged.adminAccessLogs) ? merged.adminAccessLogs : [];
  merged.teamAssignments = merged.teamAssignments && typeof merged.teamAssignments === "object" ? merged.teamAssignments : {};
  merged.bannedUsers = Array.isArray(merged.bannedUsers) ? merged.bannedUsers : [];
  merged.kickedLogs = Array.isArray(merged.kickedLogs) ? merged.kickedLogs : [];
  merged.alboWins = Array.isArray(merged.alboWins) ? merged.alboWins : [];
  merged.coachesList = Array.isArray(merged.coachesList) ? merged.coachesList : structuredClone(SEED_COACHES);
  merged.teams = Array.isArray(merged.teams) && merged.teams.length ? merged.teams : structuredClone(DEFAULT_STATE.teams);
  merged.loans = Array.isArray(merged.loans) ? merged.loans : [];
  merged.loanSanctionAlerts = Array.isArray(merged.loanSanctionAlerts) ? merged.loanSanctionAlerts : [];
  merged.presenceMap = merged.presenceMap && typeof merged.presenceMap === "object" ? merged.presenceMap : {};
  return merged;
}

function pushStateToFirestore() {
  if (!_leagueDocRef || _isApplyingRemoteState) return;
  clearTimeout(_remoteSaveTimer);
  _remoteSaveTimer = setTimeout(() => {
    try {
      const payload = {
        ...state,
        // Non forziamo il ruolo locale di un altro utente quando aggiorniamo i dati condivisi
        role: undefined,
        updatedAt: Date.now()
      };
      delete payload.role;
      _leagueDocRef
        .set(payload, { merge: false })
        .then(() => updateSyncBadge("Cloud: Sincronizzato", true))
        .catch((err) => {
          console.error("Errore salvataggio Firestore:", err);
          updateSyncBadge("Cloud: Errore salvataggio", false);
        });
    } catch (err) {
      console.error("Errore preparazione salvataggio Firestore:", err);
    }
  }, 150);
}

function initFirebaseRealtimeSync() {
  if (!hasValidFirebaseConfig()) {
    updateSyncBadge("Locale (Firebase da configurare)", false);
    initPresenceTracking();
    return;
  }

  const startCompat = () => {
    if (!window.firebase || !window.firebase.firestore) {
      updateSyncBadge("SDK Firebase non caricato", false);
      initPresenceTracking();
      return;
    }
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      _db = firebase.firestore();
      if (typeof window.firebase.storage === "function") {
        _storage = firebase.storage();
      }
      _leagueDocRef = _db.collection(FIRESTORE_LEAGUE_COLLECTION).doc(FIRESTORE_LEAGUE_DOC_ID);
      updateSyncBadge("Cloud: Connessione...", false);
      initPresenceTracking();

      _leagueDocRef.onSnapshot(
        (docSnap) => {
          if (!docSnap.exists) {
            _isApplyingRemoteState = true;
            const seedPayload = { ...structuredClone(DEFAULT_STATE), updatedAt: Date.now() };
            delete seedPayload.role;
            _leagueDocRef.set(seedPayload).finally(() => {
              _isApplyingRemoteState = false;
            });
            return;
          }
          const remoteData = docSnap.data() || {};
          const localRole = state.role;
          _isApplyingRemoteState = true;
          state = mergeRemotePayload(remoteData);
          state.role = localRole === "admin" && isAdminUnlocked() ? "admin" : "allenatore";
          syncActiveParticipantSession();
          writePresenceHeartbeat();
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
          renderAll();
          _isApplyingRemoteState = false;
          updateSyncBadge("Cloud: Live", true);
        },
        (err) => {
          console.error("Errore listener Firestore:", err);
          updateSyncBadge("Cloud: Offline / Permessi", false);
        }
      );
    } catch (err) {
      console.error("Errore inizializzazione Firebase:", err);
      updateSyncBadge("Cloud: Errore config", false);
    }
  };

  if (window.firebase && window.firebase.firestore) {
    if (typeof window.firebase.storage !== "function") {
      const sSt = document.createElement("script");
      sSt.src = "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage-compat.js";
      sSt.onload = startCompat;
      document.head.appendChild(sSt);
    } else {
      startCompat();
    }
  } else {
    // Carica automaticamente Firebase Compat SDK se non gia incluso nell'HTML
    const sApp = document.createElement("script");
    sApp.src = "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js";
    sApp.onload = () => {
      const sDb = document.createElement("script");
      sDb.src = "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js";
      sDb.onload = () => {
        const sSt = document.createElement("script");
        sSt.src = "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage-compat.js";
        sSt.onload = startCompat;
        sSt.onerror = startCompat;
        document.head.appendChild(sSt);
      };
      document.head.appendChild(sDb);
    };
    document.head.appendChild(sApp);
  }
}

// --- NOTIFICA RICHIESTA ADMIN + REGISTRO ACCESSI ADMIN (DATA E ORA) ---
function ensureAdminLogArrays() {
  state.adminUnlockRequests = Array.isArray(state.adminUnlockRequests) ? state.adminUnlockRequests : [];
  state.adminAccessLogs = Array.isArray(state.adminAccessLogs) ? state.adminAccessLogs : [];
}

function recordAdminAccessLog(adminName, methodLabel = "Accesso Admin") {
  ensureAdminLogArrays();
  const nowStr = new Date().toLocaleString("it-IT");
  const entry = {
    id: "admlog_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    name: String(adminName || "Admin").trim() || "Admin",
    method: methodLabel,
    accessedAt: nowStr
  };
  state.adminAccessLogs.unshift(entry);
  state.adminAccessLogs = state.adminAccessLogs.slice(0, 100);
  try {
    localStorage.setItem(ADMIN_ACCESS_LOG_KEY, JSON.stringify(state.adminAccessLogs));
  } catch {}
  saveState();
}

function getRequesterDisplayName() {
  const dev = typeof getLocalDeviceParticipant === "function" ? getLocalDeviceParticipant() : null;
  const matched = typeof findMatchedParticipant === "function" ? findMatchedParticipant(dev) : null;
  return (matched?.name || dev?.name || "Utente").trim();
}

function notifyAdminRoleRequest(sourceLabel = "Richiesta ruolo Admin") {
  ensureAdminLogArrays();
  const who = getRequesterDisplayName();
  const sid = typeof getOrCreatePresenceSessionId === "function" ? getOrCreatePresenceSessionId() : "sess";
  const exists = state.adminUnlockRequests.some(
    (r) => r.status === "pending" && String(r.sessionId) === String(sid)
  );
  if (!exists) {
    state.adminUnlockRequests.unshift({
      id: "admreq_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      sessionId: sid,
      name: who,
      source: sourceLabel,
      status: "pending",
      createdAt: new Date().toLocaleString("it-IT")
    });
    saveState();
  }
}

async function requestAdminRoleOrNotify(sourceLabel = "Passa admin") {
  if (state.role === "admin" && isAdminUnlocked()) return true;
  if (typeof unlockAdminWithPasswordPrompt === "function") {
    return await unlockAdminWithPasswordPrompt(sourceLabel, { notifyOnFailOrCancel: true });
  }
  notifyAdminRoleRequest(sourceLabel);
  alert("Notifica inviata nella Zona Admin per la conferma.");
  return false;
}

window.confirmAdminRequest = function (reqId) {
  if (!requireAdminAction("Solo l'Admin può confermare le richieste.")) return;
  ensureAdminLogArrays();
  const req = state.adminUnlockRequests.find((r) => String(r.id) === String(reqId));
  if (!req) return;
  req.status = "confirmed";

  state.participants = Array.isArray(state.participants) ? state.participants : [];
  let p = state.participants.find(
    (item) => String(item.name || "").trim().toLowerCase() === String(req.name || "").trim().toLowerCase()
  );
  if (!p) {
    p = {
      id: "p-adm-" + Date.now(),
      name: req.name,
      teamId: state.teams?.[0]?.id || "",
      isAdmin: true
    };
    state.participants.push(p);
  } else {
    p.isAdmin = true;
  }

  recordAdminAccessLog(req.name, "Confermato da Admin");
  saveState();
  renderAll();
};

window.dismissAdminRequest = function (reqId) {
  if (!requireAdminAction("Solo l'Admin può rifiutare le richieste.")) return;
  ensureAdminLogArrays();
  const req = state.adminUnlockRequests.find((r) => String(r.id) === String(reqId));
  if (!req) return;
  req.status = "dismissed";
  saveState();
  renderAdminRequestsAndLogs();
};

window.clearAdminAccessLogs = function () {
  if (!requireAdminAction("Solo l'Admin può svuotare il registro accessi.")) return;
  state.adminAccessLogs = [];
  try {
    localStorage.removeItem(ADMIN_ACCESS_LOG_KEY);
  } catch {}
  saveState();
  renderAdminRequestsAndLogs();
};

function renderAdminRequestsAndLogs() {
  const host = document.getElementById("participantsRolesList");
  if (!host) return;
  ensureAdminLogArrays();

  const pending = state.adminUnlockRequests.filter((r) => r.status === "pending");
  const logs = state.adminAccessLogs;

  const boxHtml = `
    <div id="fmlAdminNotifyAndLogContainer">
      <div class="sub-box" style="margin-bottom:12px;">
        <h4 style="margin:0 0 8px;">Notifiche Richiesta Admin (${pending.length})</h4>
        ${
          pending.length
            ? `<div class="stack-list">
                ${pending
                  .map(
                    (r) => `
                    <div class="feed-item" style="padding:8px 10px;">
                      <strong>${r.name}</strong> chiede di diventare Admin
                      <div class="muted-note" style="font-size:0.78rem;margin-top:2px;">${r.source} • ${r.createdAt}</div>
                      <div class="action-row" style="margin-top:8px;">
                        <button type="button" class="btn-primary" onclick="confirmAdminRequest('${r.id}')">Conferma</button>
                        <button type="button" class="btn-ghost" onclick="dismissAdminRequest('${r.id}')">Rifiuta</button>
                      </div>
                    </div>`
                  )
                  .join("")}
              </div>`
            : `<p class="muted-note" style="margin:0;">Nessuna richiesta Admin in attesa.</p>`
        }
      </div>

      <div class="sub-box" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h4 style="margin:0;">Registro Accessi Admin (${logs.length})</h4>
          ${
            logs.length
              ? `<button type="button" class="btn-ghost" style="padding:2px 8px;font-size:0.75rem;" onclick="clearAdminAccessLogs()">Svuota</button>`
              : ""
          }
        </div>
        ${
          logs.length
            ? `<div class="stack-list" style="max-height:200px;overflow-y:auto;">
                ${logs
                  .map(
                    (l) => `
                    <div class="feed-item" style="padding:6px 10px;font-size:0.84rem;">
                      <strong>${l.name}</strong> — <span class="muted-note">${l.method}</span>
                      <div class="muted-note" style="font-size:0.76rem;margin-top:2px;">Data e ora: <strong>${l.accessedAt}</strong></div>
                    </div>`
                  )
                  .join("")}
              </div>`
            : `<p class="muted-note" style="margin:0;">Nessun accesso Admin registrato.</p>`
        }
      </div>
    </div>
  `;

  const existing = document.getElementById("fmlAdminNotifyAndLogContainer");
  if (existing) existing.remove();
  host.insertAdjacentHTML("afterbegin", boxHtml);
}

function enforceAdminPinOnRoleChange(selectEl) {
  if (!selectEl) return;
  const desiredRole = selectEl.value;
  if (desiredRole !== "admin") {
    state.role = "allenatore";
    saveState();
    renderAll();
    return;
  }

  if (isAdminUnlocked()) {
    state.role = "admin";
    saveState();
    renderAll();
    return;
  }

  const enteredPin = prompt("Inserisci la parola chiave / password Admin per sbloccare la modalita Admin:");
  if (enteredPin !== null && enteredPin === ADMIN_ACCESS_PIN) {
    setAdminUnlocked(true);
    state.role = "admin";
    saveState();
    renderAll();
  } else {
    if (enteredPin !== null) {
      alert("Password / parola chiave Admin non corretta.");
    }
    state.role = "allenatore";
    selectEl.value = "allenatore";
    saveState();
    renderAll();
  }
}

const STORAGE_KEY = "fml_manageriale_v8";
const LEDGER_SCALE_MAX = 1000;

const FACILITY_LEVEL_CONFIG = {
  stadio: {
    label: "Stadio",
    levels: {
      1: { bonus: "Stadio base, 5000 posti", cost: 0 },
      2: { bonus: "Stadio locale, 15000 posti", cost: 10 },
      3: { bonus: "Stadio provinciale, 30000 posti", cost: 25 },
      4: { bonus: "Stadio regionale, 55000 posti", cost: 50 },
      5: { bonus: "Stadio nazionale, 80000 posti", cost: 75 }
    }
  },
  allenamento: {
    label: "Strutture allenamento",
    levels: {
      1: { bonus: "Bonus crescita 5%", cost: 0 },
      2: { bonus: "Bonus crescita 6%", cost: 8 },
      3: { bonus: "Bonus crescita 7%, +1 Slot allenamento", cost: 18 },
      4: { bonus: "Bonus crescita 8%", cost: 35 },
      5: { bonus: "Bonus crescita 10% + 1 Slot allenamento", cost: 60 }
    }
  },
  accademia: {
    label: "Accademia (Primavera)",
    levels: {
      1: { bonus: "Bonus crescita primavera 5%", cost: 0 },
      2: { bonus: "Bonus crescita primavera 6%", cost: 8 },
      3: { bonus: "+1 Slot under-21 (prima squadra) ", cost: 15 },
      4: { bonus: "Bonus crescita 8%", cost: 30 },
      5: { bonus: "Bonus crescita 10% +1 Slot under-21 (prima squadra)", cost: 50 }
    }
  }
};

const ALBO_CATEGORIES = [
  { id: "champions", title: "UEFA Champions League", targetType: "team" },
  { id: "europa-league", title: "UEFA Europa League", targetType: "team" },
  { id: "supercoppa-ita", title: "Supercoppa Italiana", targetType: "team" },
  { id: "supercoppa-eu", title: "Supercoppa Europea", targetType: "team" },
  { id: "campionato", title: "FML League", targetType: "team" },
  { id: "coppa-italia", title: "Coppa Italia", targetType: "team" },
  { id: "capocannoniere", title: "Capocannoniere", targetType: "player" },
  { id: "miglior-dirigente", title: "Migliori Dirigenti", targetType: "participant" },
  { id: "imprenditore", title: "Imprenditori", targetType: "participant" },
  { id: "assistman", title: "Assistman", targetType: "player" }
];

const SEED_ROSA = [
  {"id": 1, "name": "Rossi Marco", "role": "A", "age": 25, "value": 0, "wage": 6, "teamId": "lattari-utd", "area": "squad"},
  {"id": 2, "name": "Ferri Luca", "role": "C", "age": 23, "value": 0, "wage": 4, "teamId": "lattari-utd", "area": "squad"},
  {"id": 3, "name": "Conti Matteo", "role": "P", "age": 27, "value": 0, "wage": 8, "teamId": "atletico-faito", "area": "squad"},
  {"id": 4, "name": "Neri Andrea", "role": "A", "age": 24, "value": 0, "wage": 3, "teamId": "", "area": "squad"}
];

const SEED_COACHES = [
  {"id": 100, "name": "Fabregas Cesc", "tier": "Top", "wage": 2.3, "systems": "4-2-3-1, 4-3-3, 3-4-2-1, 4-4-2, 3-2-4-1", "bonus": "ALL-01"},
  {"id": 101, "name": "Gasperini Gianpiero", "tier": "Top", "wage": 2.3, "systems": "3-4-2-1, 4-2-3-1, 4-3-3, 3-5-2, 4-4-2", "bonus": "ALL-02"},
  {"id": 102, "name": "Chivu Cristian", "tier": "Top", "wage": 2.5, "systems": "3-5-2, 3-4-2-1, 4-3-3, 4-2-3-1, 5-3-2", "bonus": "ALL-03"},
  {"id": 103, "name": "Pisacane Fabio", "tier": "Bassa", "wage": 0.9, "systems": "4-3-3, 3-5-2, 4-2-3-1", "bonus": "ALL-04"},
  {"id": 104, "name": "Alvini Massimiliano", "tier": "Media", "wage": 1.2, "systems": "3-4-2-1, 4-3-1-2, 3-5-2, 4-4-2", "bonus": "ALL-05"},
  {"id": 105, "name": "Spalletti Luciano", "tier": "Top", "wage": 2.5, "systems": "4-2-3-1, 4-3-3, 3-4-2-1, 3-5-2, 4-1-4-1", "bonus": "ALL-06"},
  {"id": 106, "name": "De Rossi Daniele", "tier": "Media", "wage": 1.5, "systems": "4-3-3, 4-2-3-1, 3-5-2, 3-4-2-1", "bonus": "ALL-07"},
  {"id": 107, "name": "Abate Ignazio", "tier": "Media", "wage": 1.1, "systems": "4-2-3-1, 4-3-3, 3-5-2, 4-4-2", "bonus": "ALL-08"},
  {"id": 108, "name": "Sarri Maurizio", "tier": "Media", "wage": 1.8, "systems": "4-3-3, 4-3-1-2, 4-2-3-1, 4-4-2", "bonus": "ALL-09"},
  {"id": 109, "name": "Gattuso Gennaro", "tier": "Top", "wage": 2.7, "systems": "4-2-3-1, 4-3-3, 4-4-2, 4-1-4-1, 4-3-1-2", "bonus": "ALL-10"},
  {"id": 110, "name": "Juric Ivan", "tier": "Bassa", "wage": 0.7, "systems": "3-4-2-1, 3-4-1-2, 3-5-2", "bonus": "ALL-11"},
  {"id": 111, "name": "Amorim Ruben", "tier": "Top", "wage": 2.1, "systems": "3-4-2-1, 3-4-3, 5-2-3, 3-5-2, 3-2-4-1", "bonus": "ALL-12"},
  {"id": 112, "name": "Allegri Massimiliano", "tier": "Top", "wage": 2.3, "systems": "3-5-2, 4-3-3, 4-4-2, 4-2-3-1, 5-3-2", "bonus": "ALL-13"},
  {"id": 113, "name": "Palladino Raffaele", "tier": "Media", "wage": 1.4, "systems": "3-4-2-1, 3-5-2, 4-2-3-1, 3-4-1-2", "bonus": "ALL-14"},
  {"id": 114, "name": "Vanoli Paolo", "tier": "Media", "wage": 1.2, "systems": "3-5-2, 3-4-2-1, 4-3-3, 4-2-3-1", "bonus": "ALL-15"},
  {"id": 115, "name": "Nicola Davide", "tier": "Bassa", "wage": 0.7, "systems": "3-5-2, 3-4-2-1, 4-4-2", "bonus": "ALL-16"},
  {"id": 116, "name": "Gilardino Alberto", "tier": "Media", "wage": 1.3, "systems": "3-5-2, 3-4-2-1, 4-3-2-1, 4-4-2", "bonus": "ALL-17"},
  {"id": 117, "name": "Zanetti Paolo", "tier": "Bassa", "wage": 0.6, "systems": "4-2-3-1, 4-3-1-2, 3-5-2", "bonus": "ALL-18"},
  {"id": 118, "name": "D'Aversa Roberto", "tier": "Bassa", "wage": 0.6, "systems": "4-3-3, 4-2-3-1, 3-4-2-1", "bonus": "ALL-19"},
  {"id": 119, "name": "Calabro Antonio Nicola", "tier": "Bassa", "wage": 0.6, "systems": "3-5-2, 3-4-2-1, 5-3-2", "bonus": "ALL-20"}
];

const SEED_U21 = [
  {"id": 200, "name": "De Marzi", "role": "Por", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 201, "name": "Mascardi", "role": "Por", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 202, "name": "Motta Eduardo", "role": "Por", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 203, "name": "Pessina Massimo", "role": "Por", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 204, "name": "Pompei", "role": "Por", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 205, "name": "Torriani", "role": "Por", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 206, "name": "Strajinar", "role": "Por", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 207, "name": "Renzetti", "role": "Por", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 208, "name": "Penev", "role": "Por", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 209, "name": "Sidiro", "role": "Por", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 210, "name": "Amey", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 211, "name": "Comuzzo Pietro", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 212, "name": "Grobnich", "role": "Dc", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 213, "name": "Kofler Rafael", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 214, "name": "Obrich", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 215, "name": "Palma Matteo", "role": "Dc", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 216, "name": "Ramon Jacob", "role": "Dc", "age": 21, "value": 0, "wage": 0.5, "teamId": "", "area": "academy"},
  {"id": 217, "name": "Ziolkowski Jan", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 218, "name": "Helland Helvin", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 219, "name": "Kouadio Eddy", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 220, "name": "Diawara San", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 221, "name": "Gomes", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 222, "name": "Maye", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 223, "name": "Rodriguez Juan", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 224, "name": "Valdepenas Victor", "role": "Dc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 225, "name": "Fernandes Viery", "role": "Dc", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 226, "name": "Bakoune", "role": "Dd", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 227, "name": "Britschgi Sascha", "role": "Dd", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 228, "name": "Jimenez Alex", "role": "Dd", "age": 21, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 229, "name": "Arizala", "role": "Ds", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 230, "name": "Bartesaghi Davide", "role": "Ds", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 231, "name": "Grandu", "role": "Ds", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 232, "name": "Idrissi Riyad", "role": "Ds", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 233, "name": "Puczka", "role": "Ds", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 234, "name": "Cacciamani Alessio", "role": "E", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 235, "name": "Cremaschi Benjamin", "role": "E", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 236, "name": "Fortini Nicolò", "role": "E", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 237, "name": "Lulli Emanuele", "role": "E", "age": 19, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 238, "name": "Amondarain Mikel", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 239, "name": "Amorim", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 240, "name": "Cichella", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 241, "name": "Colombo Lorenzo", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 242, "name": "Comotto", "role": "M", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 243, "name": "Gorter", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 244, "name": "Lipani Luca", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 245, "name": "Liteta", "role": "M", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 246, "name": "Miller Lennon", "role": "M", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 247, "name": "Oulai Christ Inao", "role": "M", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 248, "name": "Romano Alessandro", "role": "M", "age": 20, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 249, "name": "Stankovic Aleksandar", "role": "M", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 250, "name": "Adzic Vasilije", "role": "C", "age": 20, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 251, "name": "Bakola Darryl", "role": "C", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 252, "name": "Foe Ondoa", "role": "C", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 253, "name": "Lahdo Marco", "role": "C", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 254, "name": "Libra", "role": "C", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 255, "name": "Mout", "role": "C", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 256, "name": "Wiafe", "role": "C", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 257, "name": "Fernandez Thiago", "role": "T", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 258, "name": "Liberali Mattia", "role": "T", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 259, "name": "Mora Rodrigo", "role": "T", "age": 19, "value": 0, "wage": 0.5, "teamId": "", "area": "academy"},
  {"id": 260, "name": "Alajbegovic Kerim", "role": "T", "age": 19, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 261, "name": "Cisse Alphadjo", "role": "T", "age": 20, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 262, "name": "Jovanovic", "role": "T", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 263, "name": "Mastantuono Franco", "role": "T", "age": 19, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 264, "name": "Meichtry", "role": "T", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 265, "name": "Przyborek", "role": "T", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 266, "name": "Addai Jayden", "role": "W", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 267, "name": "Diallo Orbert", "role": "W", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 268, "name": "Diao Assane", "role": "W", "age": 21, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 269, "name": "Fini", "role": "W", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 270, "name": "Lisman", "role": "W", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 271, "name": "Laerke", "role": "W", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 272, "name": "Njie Samuel", "role": "W", "age": 21, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 273, "name": "Rodriguez Jesu", "role": "W", "age": 21, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 274, "name": "Ekhator Jeff", "role": "A", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 275, "name": "Lontani Simone", "role": "A", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 276, "name": "Robinho jr", "role": "A", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 277, "name": "Robinson Jay", "role": "A", "age": 19, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 278, "name": "Vinciati", "role": "A", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 279, "name": "Yildiz Kenan", "role": "A", "age": 21, "value": 0, "wage": 0.25, "teamId": "", "area": "academy"},
  {"id": 280, "name": "Camarda Francesco", "role": "Pc", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 281, "name": "De Martis", "role": "Pc", "age": 18, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 282, "name": "Esposito Francesco Pio", "role": "Pc", "age": 21, "value": 0, "wage": 0.5, "teamId": "", "area": "academy"},
  {"id": 283, "name": "Esteban", "role": "Pc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 284, "name": "Gueye Idrissa", "role": "Pc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 285, "name": "Mendy Paul", "role": "Pc", "age": 19, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 286, "name": "Trepy", "role": "Pc", "age": 20, "value": 0, "wage": 0.1, "teamId": "", "area": "academy"},
  {"id": 287, "name": "Varela Gustavo", "role": "Pc", "age": 21, "value": 0, "wage": 0.5, "teamId": "", "area": "academy"}
];

const DEFAULT_STATE = {
  role: "allenatore",
  directFileLink: { label: "", url: "" },
  participants: [],
  theme: {
    accent: "#2ea063",
    bg: "#0c1510",
    leagueName: "FANTA MONTI LATTARI",
    leagueSubtitle: "Gestionale Fantacalcio Manageriale",
    bannerUrl: "",
    logoUrl: ""
  },
  officials: [
    { id: 1, title: "Benvenuti nella Stagione Manageriale", text: "Budget iniziale 500M diviso sui fondi. Inviate il bilancio ogni 5 partite." }
  ],
  news: [
    { id: 1, category: "Rumors", title: "Sondaggio per un esterno d'attacco", desc: "Circolano voci su un possibile scambio prima del prossimo turno.", photo: "" },
    { id: 2, category: "Ufficializzato", title: "Chiuso il rinnovo in dirigenza", desc: "Confermato lo staff tecnico per il ciclo in corso.", photo: "" },
    { id: 3, category: "Societa", title: "Focus sui fondi societari", desc: "Il Fondo Societa accetta solo invii in entrata.", photo: "" },
    { id: 4, category: "Partite", title: "Pronti alle prime 5 partite", desc: "Al termine del blocco va inviato il bilancio con stipendi.", photo: "" }
  ],
  teams: [
    {
      id: "lattari-utd",
      name: "Lattari United",
      coach: "Fabregas Cesc",
      directors: "D. Esposito, M. Greco",
      stadium: "Arena dei Lattari",
      capacity: 24000,
      kit: "Maglia verde smeraldo con dettagli oro",
      kitImg: "",
      crest: "",
      sanctions: [],
      funds: { acquisti: 220, ingaggi: 180, societa: 100 },
      ledger: { entrate: 0, uscite: 0 },
      structures: { stadio: 1, allenamento: 1, accademia: 1 }
    },
    {
      id: "atletico-faito",
      name: "Atletico Faito",
      coach: "Gasperini Gianpiero",
      directors: "A. Romano, L. De Luca",
      stadium: "Stadio Monte Faito",
      capacity: 19500,
      kit: "Maglia granata con banda celeste",
      kitImg: "",
      crest: "",
      sanctions: [],
      funds: { acquisti: 200, ingaggi: 200, societa: 100 },
      ledger: { entrate: 0, uscite: 0 },
      structures: { stadio: 1, allenamento: 1, accademia: 1 }
    }
  ],
  rosaList: structuredClone(SEED_ROSA),
  under21List: structuredClone(SEED_U21),
  playersList: structuredClone(SEED_ROSA).concat(structuredClone(SEED_U21)),
  coachesList: structuredClone(SEED_COACHES),
  rulesText: "REGOLAMENTO FANTA MONTI LATTARI\n\nCarica qui il tuo file Word (.docx) oppure consulta le regole della lega manageriale.",
  alboWins: [],
  alboImages: {},
  trainingRequests: [],
  ledgerEntries: [],
  submissions: [],
  accessRequests: [],
  teamAssignments: {},
  bannedUsers: [],
  kickedLogs: [],
  loans: [],
  loanSanctionAlerts: [],
  presenceMap: {}
};

function syncAllPlayersCache() {
  state.playersList = [...(state.rosaList || []), ...(state.under21List || [])];
}

function getActivePlayerList() {
  return activeListoniTab === "under21" ? state.under21List : state.rosaList;
}

function calcWageByQuote(q) {
  const n = Number(q || 0);
  if (n <= 10) return 0.1;
  if (n <= 50) return 0.25;
  return 0.5;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    const merged = { ...structuredClone(DEFAULT_STATE), ...parsed };
    if (!Array.isArray(parsed.rosaList) && !Array.isArray(parsed.under21List) && Array.isArray(parsed.playersList)) {
      merged.under21List = parsed.playersList.filter((p) => Number(p.age) <= 21);
      merged.rosaList = parsed.playersList.filter((p) => Number(p.age) > 21);
    }
    merged.rosaList = Array.isArray(merged.rosaList) ? merged.rosaList : structuredClone(SEED_ROSA);
    merged.under21List = Array.isArray(merged.under21List) ? merged.under21List : structuredClone(SEED_U21);
    merged.playersList = [...merged.rosaList, ...merged.under21List];
    merged.ledgerEntries = Array.isArray(merged.ledgerEntries) ? merged.ledgerEntries : [];
    merged.bannedUsers = Array.isArray(merged.bannedUsers) ? merged.bannedUsers : [];
    merged.kickedLogs = Array.isArray(merged.kickedLogs) ? merged.kickedLogs : [];
    merged.loans = Array.isArray(merged.loans) ? merged.loans : [];
    merged.loanSanctionAlerts = Array.isArray(merged.loanSanctionAlerts) ? merged.loanSanctionAlerts : [];
    merged.presenceMap = merged.presenceMap && typeof merged.presenceMap === "object" ? merged.presenceMap : {};
    if (merged.role === "admin" && !isAdminUnlocked()) {
      merged.role = "allenatore";
    }
    return merged;
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

let state = loadState();
let activeNewsCat = "Tutte";
let selectedCrestId = state.teams[0]?.id || "";
let activeOpTeamId = state.teams[0]?.id || "";
let activeListoniTab = "giocatori";

function buildSlimLocalState(fullState) {
  const stripDataUrl = (val) => (typeof val === "string" && val.startsWith("data:") && !_storageUnavailable ? "" : val || "");
  return {
    role: fullState.role,
    coachTeamId: fullState.coachTeamId,
    directFileLink: fullState.directFileLink,
    participants: fullState.participants,
    theme: {
      ...(fullState.theme || {}),
      bannerUrl: stripDataUrl(fullState.theme?.bannerUrl),
      logoUrl: stripDataUrl(fullState.theme?.logoUrl)
    },
    officials: fullState.officials,
    news: (fullState.news || []).map((n) => ({
      ...n,
      photo: stripDataUrl(n.photo)
    })),
    teams: (fullState.teams || []).map((t) => ({
      ...t,
      kitImg: stripDataUrl(t.kitImg),
      crest: stripDataUrl(t.crest)
    })),
    rosaList: fullState.rosaList,
    under21List: fullState.under21List,
    rulesText: fullState.rulesText,
    alboWins: fullState.alboWins,
    alboImages: {},
    trainingRequests: fullState.trainingRequests,
    ledgerEntries: (fullState.ledgerEntries || []).slice(0, 50),
    submissions: (fullState.submissions || []).slice(0, 50),
    bannedUsers: fullState.bannedUsers || [],
    kickedLogs: fullState.kickedLogs || [],
    loans: fullState.loans || [],
    loanSanctionAlerts: fullState.loanSanctionAlerts || [],
    presenceMap: fullState.presenceMap || {}
  };
}

function saveState() {
  syncAllPlayersCache();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    try {
      const slimState = buildSlimLocalState(state);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slimState));
    } catch (err2) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (err3) {}
    }
  }
  pushStateToFirestore();
}

// Helper per aggiornare bilancio + fondi trasferimenti in automatico
function applyLedgerEntryToTeam(team, side, amount, typeKey, typeLabel, note) {
  const val = Number(amount || 0);
  if (!team || !Number.isFinite(val) || val <= 0) return;
  team.funds = team.funds || { acquisti: 0, ingaggi: 0, societa: 0 };
  team.ledger = team.ledger || { entrate: 0, uscite: 0 };

  const rounded = Number(val.toFixed(2));
  if (side === "entrate") {
    team.ledger.entrate = Number((Number(team.ledger.entrate || 0) + rounded).toFixed(2));
    team.funds.acquisti = Number((Number(team.funds.acquisti || 0) + rounded).toFixed(2));
  } else {
    team.ledger.uscite = Number((Number(team.ledger.uscite || 0) + rounded).toFixed(2));
    team.funds.acquisti = Number((Number(team.funds.acquisti || 0) - rounded).toFixed(2));
  }

  state.ledgerEntries = Array.isArray(state.ledgerEntries) ? state.ledgerEntries : [];
  state.ledgerEntries.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    teamId: team.id,
    teamName: team.name,
    typeKey: typeKey || (side === "entrate" ? "incassi" : "spese"),
    typeLabel: typeLabel || (side === "entrate" ? "Incassi" : "Spese"),
    side,
    amount: rounded,
    note: note || "",
    date: new Date().toLocaleDateString("it-IT")
  });
}

function getTeamSquad(teamId) {
  return (state.playersList || []).filter((p) => p.teamId === teamId && (p.area || "squad") === "squad");
}

function getTeamAcademy(teamId) {
  return (state.playersList || []).filter((p) => p.teamId === teamId && p.area === "academy");
}

function getSquadMoveCost(valueM) {
  const val = Number(valueM || 0);
  if (val <= 20) return 0.25;
  if (val <= 50) return 0.5;
  return 1.0;
}

function getTrainingSlotsCount(team) {
  const lv = Number(team?.structures?.allenamento || 1);
  if (lv >= 5) return 5;
  if (lv >= 3) return 4;
  return 3;
}

function getMaxFirstTeamU21Slots(team) {
  const lv = Number(team?.structures?.accademia || 1);
  if (lv >= 5) return 5;
  if (lv >= 3) return 4;
  return 3;
}

function getFirstTeamU21Count(teamId) {
  return getTeamSquad(teamId).filter((p) => Number(p.age) <= 21).length;
}

// --- NAVIGAZIONE (delega sicura) ---
document.addEventListener("click", (e) => {
  const link = e.target.closest(".nav-item[data-section]");
  if (!link) return;
  e.preventDefault();
  const secId = link.dataset.section;
  const targetSec = document.getElementById(secId);
  if (!targetSec) return;
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.section === secId));
  document.querySelectorAll(".page-section").forEach((s) => {
    const isTarget = s.id === secId;
    s.classList.toggle("active", isTarget);
    s.style.display = isTarget ? "" : "none";
  });
  if (secId === "prestiti" && typeof renderLoansSection === "function") {
    renderLoansSection();
  }
});

document.getElementById("resetStorageBtn")?.addEventListener("click", () => {
  if (state.role !== "admin") {
    alert("Solo l'Admin puo usare il pulsante di reset.");
    return;
  }
  const enteredPin = prompt("Inserisci la parola chiave / password Admin per confermare il reset:");
  if (enteredPin === null) return;
  if (enteredPin !== ADMIN_ACCESS_PIN) {
    alert("Password / parola chiave Admin non corretta. Reset annullato.");
    return;
  }
  setAdminUnlocked(true);
  localStorage.removeItem(STORAGE_KEY);
  state = structuredClone(DEFAULT_STATE);
  state.role = "admin";
  state.theme = {
    ...(state.theme || {}),
    accent: "#2ea063",
    bg: "#0c1510",
    bannerUrl: "",
    logoUrl: ""
  };
  selectedCrestId = state.teams[0]?.id || "";
  activeOpTeamId = state.teams[0]?.id || "";
  document.documentElement.style.setProperty("--accent", "#2ea063");
  document.documentElement.style.setProperty("--bg", "#0c1510");
  saveState();
  renderAll();
  initFirebaseRealtimeSync();
});

// --- RUOLO & TEMA ---
function syncAdminVisibilityAndHomeButton() {
  const isAdmin = state.role === "admin";

  // Nasconde la sezione/categoria Admin agli allenatori come se non esistesse
  const adminNavs = document.querySelectorAll('.nav-item[data-section="admin"], [data-nav="admin"], a[href="#admin"], button[data-section="admin"]');
  adminNavs.forEach((el) => {
    el.style.display = isAdmin ? "" : "none";
  });

  const adminSections = document.querySelectorAll('#admin, .page-section[data-section="admin"], [data-admin-section="true"]');
  adminSections.forEach((sec) => {
    sec.style.display = isAdmin ? "" : "none";
    if (!isAdmin && sec.classList.contains("active")) {
      sec.classList.remove("active");
      const homeSec = document.getElementById("home") || document.querySelector(".page-section");
      if (homeSec) {
        homeSec.classList.add("active");
      }
      document.querySelectorAll(".nav-item").forEach((n) => {
        n.classList.toggle("active", n.dataset.section === (homeSec?.id || "home"));
      });
    }
  });

  // Rimuove eventuali blocchi residui .locked-role
  document.querySelectorAll(".locked-role").forEach((el) => {
    el.classList.remove("locked-role");
    el.style.pointerEvents = "";
    el.style.opacity = "";
  });

  // Bottone "Passa admin" nella zona designata della Home
  let btn = document.getElementById("homePassaAdminBtn");
  const designatedSlot =
    document.getElementById("homePassaAdminSlot") ||
    document.getElementById("passaAdminSlot") ||
    document.getElementById("homeAdminSlot") ||
    document.querySelector("#home .home-passa-admin-slot") ||
    document.querySelector("#home [data-passa-admin]") ||
    document.querySelector("#home .section-header-flex") ||
    document.querySelector("#home header") ||
    document.getElementById("home");

  if (designatedSlot && !btn) {
    btn = document.createElement("button");
    btn.id = "homePassaAdminBtn";
    btn.type = "button";
    btn.className = "btn-ghost";
    btn.textContent = "Passa admin";
    btn.style.cssText = "padding:5px 10px;font-size:0.8rem;";
    btn.addEventListener("click", () => {
      if (state.role === "admin") return;
      const enteredPin = prompt("Inserisci il codice Admin:");
      if (enteredPin === null) return;
      if (enteredPin === ADMIN_ACCESS_PIN) {
        setAdminUnlocked(true);
        state.role = "admin";
        saveState();
        renderAll();
      } else {
        alert("Codice Admin non corretto.");
      }
    });
    designatedSlot.appendChild(btn);
  } else if (btn && designatedSlot && btn.parentElement !== designatedSlot) {
    designatedSlot.appendChild(btn);
  }

  if (btn) {
    btn.style.display = isAdmin ? "none" : "inline-flex";
  }
}

function applyRoleAndTheme() {
  const accentVal = (state.theme && state.theme.accent) || "#2ea063";
  const bgVal = (state.theme && state.theme.bg) || "#0c1510";
  document.documentElement.style.setProperty("--accent", accentVal);
  document.documentElement.style.setProperty("--bg", bgVal);
  const titleEl = document.getElementById("leagueTitleEl");
  const subEl = document.getElementById("leagueSubtitleEl");
  if (titleEl) titleEl.textContent = state.theme.leagueName;
  if (subEl) subEl.textContent = state.theme.leagueSubtitle;

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal("adminLeagueName", state.theme.leagueName);
  setVal("adminLeagueSubtitle", state.theme.leagueSubtitle);
  setVal("themeAccentColor", state.theme.accent);
  setVal("themeBgColor", state.theme.bg);
  setVal("adminRoleSelect", state.role);

  applyBannerAndLogoVisuals();

  const isAdmin = state.role === "admin";
  const badge = document.getElementById("roleBadge");
  if (badge) badge.textContent = isAdmin ? "Ruolo: Admin" : "Ruolo: Allenatore";

  const resetBtn = document.getElementById("resetStorageBtn");
  if (resetBtn) {
    resetBtn.disabled = false;
    resetBtn.style.display = isAdmin ? "" : "none";
  }

  syncAdminVisibilityAndHomeButton();
}

// --- HOME ---
function canDeleteOfficial(official) {
  if (!official) return false;
  return state.role === "admin";
}

window.deleteOfficial = function (officialId) {
  const target = (state.officials || []).find((o) => String(o.id) === String(officialId));
  if (!canDeleteOfficial(target)) return;
  state.officials = (state.officials || []).filter((o) => String(o.id) !== String(officialId));
  saveState();
  renderOfficials();
};

function canDeleteNews(newsItem) {
  if (!newsItem) return false;
  return state.role === "admin";
}

window.deleteNews = function (newsId) {
  const target = (state.news || []).find((n) => String(n.id) === String(newsId));
  if (!canDeleteNews(target)) return;
  state.news = (state.news || []).filter((n) => String(n.id) !== String(newsId));
  saveState();
  renderNewsFeed();
};

function renderOfficials() {
  const el = document.getElementById("officialList");
  if (!el) return;
  el.innerHTML = (state.officials || []).length
    ? state.officials
        .map(
          (o) => `<div class="feed-item">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <strong>${o.title}</strong>
              ${
                canDeleteOfficial(o)
                  ? `<button type="button" class="btn-ghost" style="padding:2px 8px;font-size:0.78rem;" onclick="deleteOfficial('${o.id}')">Elimina</button>`
                  : ""
              }
            </div>
            <p class="muted-note" style="margin-top:4px;">${o.text}</p>
          </div>`
        )
        .join("")
    : `<p class="muted-note">Nessun comunicato ufficiale pubblicato.</p>`;
}

document.getElementById("officialForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!requireAdminAction("Solo l'Admin puo pubblicare annunci ufficiali.")) return;
  state.officials.unshift({
    id: Date.now(),
    title: document.getElementById("officialTitle").value.trim(),
    text: document.getElementById("officialText").value.trim(),
    authorRole: state.role,
    authorTeamId: activeOpTeamId || state.coachTeamId || ""
  });
  saveState();
  e.target.reset();
  renderOfficials();
});


document.getElementById("toggleNewsFormBtn")?.addEventListener("click", () => {
  document.getElementById("newsForm")?.classList.toggle("hidden");
});

document.querySelectorAll("#newsCategoryFilters .filter-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeNewsCat = btn.dataset.cat;
    document.querySelectorAll("#newsCategoryFilters .filter-chip").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    renderNewsFeed();
  });
});

function renderNewsFeed() {
  const el = document.getElementById("newsFeed");
  if (!el) return;
  const list = activeNewsCat === "Tutte" ? state.news : state.news.filter((n) => n.category === activeNewsCat);
  el.innerHTML = list.length
    ? list
        .map(
          (n) => `
        <article class="feed-item">
          ${n.photo ? `<img src="${n.photo}" alt="${n.title}" />` : ""}
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="tag-pill">${n.category}</span>
            ${
              canDeleteNews(n)
                ? `<button type="button" class="btn-ghost" style="padding:2px 8px;font-size:0.78rem;" onclick="deleteNews('${n.id}')">Elimina</button>`
                : ""
            }
          </div>
          <h4 style="margin:8px 0 4px;">${n.title}</h4>
          <p class="muted-note">${n.desc}</p>
        </article>`
        )
        .join("")
    : `<p class="muted-note">Nessuna news per questa categoria.</p>`;
}

document.getElementById("newsForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const category = document.getElementById("newsCategory").value;
  const title = document.getElementById("newsTitle").value.trim();
  const desc = document.getElementById("newsDesc").value.trim();
  const file = document.getElementById("newsPhoto").files[0];

  const pushNews = (photo) => {
    state.news.unshift({ id: Date.now(), category, title, desc, photo: photo || "" });
    saveState();
    e.target.reset();
    document.getElementById("newsForm")?.classList.add("hidden");
    renderNewsFeed();
  };

  if (file) {
    uploadImageToStorage(file, "news").then((url) => pushNews(url));
  } else pushNews("");
});

// --- SQUADRE ---
function renderTeamsSection() {
  const grid = document.getElementById("crestsGrid");
  const detail = document.getElementById("teamDetailView");
  if (!grid || !detail) return;
  grid.innerHTML = "";
  state.teams.forEach((t) => {
    const card = document.createElement("div");
    card.className = `crest-card ${t.id === selectedCrestId ? "active" : ""}`;
    card.innerHTML = `
      <div class="crest-circle">${t.crest ? `<img src="${t.crest}" alt="${t.name}" />` : t.name.slice(0, 2).toUpperCase()}</div>
      <strong>${t.name}</strong>
    `;
    card.addEventListener("click", () => {
      selectedCrestId = t.id;
      renderTeamsSection();
    });
    grid.appendChild(card);
  });

  const team = state.teams.find((t) => t.id === selectedCrestId) || state.teams[0];
  if (!team) {
    detail.innerHTML = `<p class="muted-note">Nessuna squadra presente.</p>`;
    return;
  }

  const squad = getTeamSquad(team.id);
  const academy = getTeamAcademy(team.id);
  const sanctionsHtml = (team.sanctions || []).length
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">${team.sanctions
        .map((s) => `<span class="sanction-badge">${s}</span>`)
        .join("")}</div>`
    : "";

  detail.innerHTML = `
    <div class="section-header-flex">
      <div style="display:flex;align-items:center;gap:14px;">
        <div class="crest-circle" style="margin:0;">${team.crest ? `<img src="${team.crest}" alt="${team.name}" />` : team.name.slice(0, 2).toUpperCase()}</div>
        <div>
          <h3 style="margin:0;">${team.name}</h3>
          <p class="muted-note">Dirigenti: ${team.directors} • Allenatore: ${team.coach}</p>
          ${sanctionsHtml}
        </div>
      </div>
      <span class="tag-pill">${team.stadium} (${Number(team.capacity).toLocaleString("it-IT")} posti)</span>
    </div>

    <div class="team-detail-layout">
      <div>
        <p><strong>Maglia:</strong> ${team.kit}</p>
        <p><strong>Strutture:</strong> Stadio Lv.${team.structures.stadio} • Allenamenti Lv.${team.structures.allenamento} • Accademia Lv.${team.structures.accademia}</p>
        <div class="two-col-grid" style="margin-top:12px;">
          <div>
            <h4>Rosa</h4>
            <ul>${squad.map((p) => `<li>[${p.role || "C"}] ${p.name} (${p.age} anni) — Val. ${p.value}M / Stip. ${p.wage}M</li>`).join("") || `<li class="muted-note">Nessun giocatore</li>`}</ul>
          </div>
          <div>
            <h4>Accademia (Primavera)</h4>
            <ul>${academy.map((p) => `<li>[${p.role || "C"}] ${p.name} (${p.age} anni) — Val. ${p.value}M / Stip. ${p.wage}M</li>`).join("") || `<li class="muted-note">Nessun giocatore</li>`}</ul>
          </div>
        </div>
      </div>

      <div class="kit-showcase">
        ${
          team.kitImg
            ? `<img src="${team.kitImg}" alt="Maglia ${team.name}" />`
            : `<p class="muted-note">Nessuna foto maglia caricata.<br/>Aggiungila da Zona Admin → Modifica Squadra.</p>`
        }
      </div>
    </div>
  `;
}

// --- ZONA OPERATIVA ---
function syncSelects() {
  const opSel = document.getElementById("opTeamSelect");
  const filterSel = document.getElementById("playerTeamFilter");
  const newPlTeam = document.getElementById("newPlTeam");
  const sancTeam = document.getElementById("sanctionTeamSelect");
  if (!opSel || !filterSel || !newPlTeam || !sancTeam) return;

  const prevFilter = filterSel.value;

  opSel.innerHTML = "";
  newPlTeam.innerHTML = `<option value="">Svincolato</option>`;
  sancTeam.innerHTML = "";
  filterSel.innerHTML = `<option value="ALL">Tutti i giocatori</option><option value="FREE">Solo svincolati</option>`;

  const isAdmin = state.role === "admin";
  if (!isAdmin) {
    if (!state.coachTeamId || !state.teams.some((t) => t.id === state.coachTeamId)) {
      state.coachTeamId = state.teams[0]?.id || "";
    }
    activeOpTeamId = state.coachTeamId;
  }

  const visibleOpTeams = isAdmin
    ? state.teams
    : state.teams.filter((t) => t.id === activeOpTeamId);

  visibleOpTeams.forEach((t) => {
    opSel.appendChild(new Option(`${t.name} — ${t.coach}`, t.id, t.id === activeOpTeamId, t.id === activeOpTeamId));
  });
  opSel.disabled = !isAdmin && visibleOpTeams.length <= 1;

  state.teams.forEach((t) => {
    filterSel.appendChild(new Option(t.name, t.id));
    newPlTeam.appendChild(new Option(t.name, t.id));
    sancTeam.appendChild(new Option(t.name, t.id));
  });

  if ([...filterSel.options].some((o) => o.value === prevFilter)) filterSel.value = prevFilter;
}

document.getElementById("opTeamSelect")?.addEventListener("change", (e) => {
  if (state.role !== "admin") {
    e.target.value = activeOpTeamId;
    return;
  }
  activeOpTeamId = e.target.value;
  const setTxt = (id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = "";
  };
  setTxt("fundTransferMsg");
  setTxt("fiveMatchesFeedback");
  setTxt("trainingQueueFeedback");
  renderParticipantAccessBar();
  renderZonaOperativa();
});

function ensureTrainingSlotElements(maxSlots) {
  let extraWrap = document.getElementById("extraTrainingSlotsWrap");
  const slot3 = document.getElementById("trainSlot3");
  const prev3 = document.getElementById("trainPreview3");
  const host = (prev3 && prev3.parentNode) || (slot3 && slot3.parentNode) || document.getElementById("trainSlot1")?.parentNode;

  if (host && !extraWrap) {
    extraWrap = document.createElement("div");
    extraWrap.id = "extraTrainingSlotsWrap";
    extraWrap.className = "stack-list";
    extraWrap.style.marginTop = "10px";
    const anchor = prev3 || slot3 || document.getElementById("trainPreview1") || document.getElementById("trainSlot1");
    if (anchor && anchor.parentNode === host) {
      anchor.insertAdjacentElement("afterend", extraWrap);
    } else {
      host.appendChild(extraWrap);
    }
  }

  for (let i = 4; i <= 5; i++) {
    const boxId = `trainExtraBox${i}`;
    const selId = `trainSlot${i}`;
    const prevId = `trainPreview${i}`;
    let box = document.getElementById(boxId);
    if (!box && extraWrap) {
      box = document.createElement("div");
      box.id = boxId;
      box.className = "sub-box";
      box.innerHTML = `<label class="muted-note" style="display:block;margin-bottom:6px;font-weight:600;">Slot Allenamento ${i} (sbloccato con Allenamenti Lv.${i === 4 ? "3" : "5"})</label>`;
      const sel = document.createElement("select");
      sel.id = selId;
      sel.className = document.getElementById("trainSlot1")?.className || "";
      const prevEl = document.createElement("div");
      prevEl.id = prevId;
      prevEl.className = "muted-note";
      prevEl.style.marginTop = "6px";
      box.appendChild(sel);
      box.appendChild(prevEl);
      extraWrap.appendChild(box);
    }
  }

  for (let i = 1; i <= 5; i++) {
    const show = i <= maxSlots;
    const box = document.getElementById(`trainExtraBox${i}`);
    const sel = document.getElementById(`trainSlot${i}`);
    const prevEl = document.getElementById(`trainPreview${i}`);
    if (box) box.style.display = show ? "" : "none";
    if (sel) {
      sel.style.display = show ? "" : "none";
      if (!show) sel.value = "";
    }
    if (prevEl) {
      prevEl.style.display = show ? "" : "none";
      if (!show) prevEl.textContent = "";
    }
  }

  if (extraWrap) {
    extraWrap.style.display = maxSlots >= 4 ? "" : "none";
  }
}

function renderTrainingPreviews(teamId) {
  const team = state.teams.find((t) => t.id === teamId) || state.teams[0];
  const squad = getTeamSquad(teamId);
  const slotCount = getTrainingSlotsCount(team);
  ensureTrainingSlotElements(slotCount);

  for (let idx = 0; idx < slotCount; idx++) {
    const selId = `trainSlot${idx + 1}`;
    const sel = document.getElementById(selId);
    const previewEl = document.getElementById(`trainPreview${idx + 1}`);
    if (!sel || !previewEl) continue;
    const prev = sel.value;
    sel.innerHTML = `<option value="">-- Seleziona giocatore (Slot ${idx + 1}/${slotCount}) --</option>` +
      squad.map((p) => `<option value="${p.id}">${p.name} (${p.age}a) — ${p.value}M</option>`).join("");
    if (squad.some((p) => String(p.id) === prev)) sel.value = prev;

    const chosen = squad.find((p) => String(p.id) === sel.value);
    if (chosen) {
      const nextVal = Number((chosen.value * 1.05).toFixed(2));
      previewEl.innerHTML = `<strong>${chosen.name}</strong><br/>Valore attuale: ${chosen.value}M → Dopo +5%: <strong>${nextVal}M</strong>`;
    } else {
      previewEl.textContent = "Nessun giocatore selezionato.";
    }

    sel.onchange = () => {
      const p = squad.find((x) => String(x.id) === sel.value);
      previewEl.innerHTML = p
        ? `<strong>${p.name}</strong><br/>Valore attuale: ${p.value}M → Dopo +5%: <strong>${Number((p.value * 1.05).toFixed(2))}M</strong>`
        : "Nessun giocatore selezionato.";
    };
  }

  const academy = getTeamAcademy(teamId);
  const acadEl = document.getElementById("academyTrainingPreview");
  if (acadEl) {
    acadEl.innerHTML = academy.length
      ? academy
          .map(
            (p) => `<div class="feed-item"><strong>${p.name}</strong> (${p.age}a)<div class="muted-note">Valore: ${p.value}M → Dopo +5%: <strong>${Number((p.value * 1.05).toFixed(2))}M</strong></div></div>`
          )
          .join("")
      : `<p class="muted-note">Nessun giocatore in accademia.</p>`;
  }
}

document.getElementById("submitFirstTeamTrainingBtn")?.addEventListener("click", () => {
  const team = state.teams.find((t) => t.id === activeOpTeamId);
  if (!team) return;
  const slotCount = getTrainingSlotsCount(team);

  const ids = Array.from({ length: slotCount }, (_, i) => document.getElementById(`trainSlot${i + 1}`)?.value)
    .filter(Boolean);
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) {
    const fb = document.getElementById("trainingQueueFeedback");
    if (fb) fb.textContent = "Seleziona almeno un giocatore della Prima Squadra.";
    return;
  }

  state.trainingRequests.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    scope: "prima-squadra",
    label: `Prima Squadra (${slotCount} slot)`,
    playerIds: uniqueIds.map(Number)
  });

  saveState();
  const fb = document.getElementById("trainingQueueFeedback");
  if (fb) fb.textContent = "Richiesta allenamento Prima Squadra inviata all'Admin per conferma.";
  renderAdminTrainingRequests();
});

document.getElementById("submitAcademyTrainingBtn")?.addEventListener("click", () => {
  const team = state.teams.find((t) => t.id === activeOpTeamId);
  if (!team) return;

  const academyIds = getTeamAcademy(team.id).map((p) => p.id);
  if (!academyIds.length) {
    const fb = document.getElementById("trainingQueueFeedback");
    if (fb) fb.textContent = "Nessun giocatore in Accademia da inviare.";
    return;
  }

  state.trainingRequests.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    scope: "accademia",
    label: "Accademia (tutti i giocatori)",
    playerIds: academyIds
  });

  saveState();
  const fb = document.getElementById("trainingQueueFeedback");
  if (fb) fb.textContent = "Richiesta allenamento Accademia inviata all'Admin per conferma.";
  renderAdminTrainingRequests();
});

function renderAdminTrainingRequests() {
  const wrap = document.getElementById("adminTrainingRequestsList");
  if (!wrap) return;

  if (!state.trainingRequests.length) {
    wrap.innerHTML = `<p class="muted-note">Nessuna richiesta di allenamento in attesa.</p>`;
    return;
  }

  wrap.innerHTML = state.trainingRequests
    .map((req) => {
      const names = req.playerIds
        .map((pid) => state.playersList.find((p) => p.id === pid)?.name)
        .filter(Boolean)
        .join(", ");

      return `
        <div class="feed-item">
          <strong>${req.teamName}</strong> — <span class="tag-pill">${req.label}</span>
          <p class="muted-note" style="margin-top:6px;">Giocatori: ${names || "Nessun giocatore trovato"}</p>
          <div class="action-row">
            <button type="button" class="btn-primary" onclick="confirmTrainingRequest(${req.id})">Conferma +5%</button>
            <button type="button" class="btn-ghost" onclick="rejectTrainingRequest(${req.id})">Rifiuta</button>
          </div>
        </div>`;
    })
    .join("");
}

window.confirmTrainingRequest = function (requestId) {
  if (state.role !== "admin") return;
  const idx = state.trainingRequests.findIndex((r) => r.id === requestId);
  if (idx === -1) return;

  const [req] = state.trainingRequests.splice(idx, 1);
  req.playerIds.forEach((pid) => {
    [...(state.rosaList || []), ...(state.under21List || [])].forEach((p) => {
      if (p.id === pid) p.value = Number((p.value * 1.05).toFixed(2));
    });
  });

  saveState();
  renderAll();
};

window.rejectTrainingRequest = function (requestId) {
  if (state.role !== "admin") return;
  state.trainingRequests = state.trainingRequests.filter((r) => r.id !== requestId);
  saveState();
  renderAdminTrainingRequests();
};

function renderZonaOperativa() {
  const team = state.teams.find((t) => t.id === activeOpTeamId) || state.teams[0];
  if (!team) return;

  const squad = getTeamSquad(team.id);
  const academy = getTeamAcademy(team.id);
  const totalFunds = Number(team.funds.acquisti) + Number(team.funds.ingaggi) + Number(team.funds.societa);

  const fundsEl = document.getElementById("opFundsCards");
  if (fundsEl) {
    fundsEl.innerHTML = `
      <div class="panel-card">
        <div class="muted-note">Fondo Acquisti</div>
        <div class="stat-big">${team.funds.acquisti}M</div>
      </div>
      <div class="panel-card">
        <div class="muted-note">Fondo Ingaggi</div>
        <div class="stat-big">${team.funds.ingaggi}M</div>
      </div>
      <div class="panel-card">
        <div class="muted-note">Fondo Societa (solo invio)</div>
        <div class="stat-big">${team.funds.societa}M</div>
        <div class="muted-note">Totale: ${totalFunds.toFixed(2)}M</div>
      </div>
    `;
  }

  const inVal = Number(team.ledger.entrate || 0);
  const outVal = Number(team.ledger.uscite || 0);
  const balance = Number((inVal - outVal).toFixed(2));
  const inPct = Math.min(100, (inVal / LEDGER_SCALE_MAX) * 100);
  const outPct = Math.min(100, (outVal / LEDGER_SCALE_MAX) * 100);

  const ledgerEl = document.getElementById("opLedgerLines");
  if (ledgerEl) {
    ledgerEl.innerHTML = `
      <div class="bar-row">
        <span style="width:110px;color:#2ecc71;font-weight:700;">Entrate: ${inVal}M</span>
        <div class="bar-track"><div class="bar-fill-in" style="width:${inPct}%;"></div></div>
      </div>
      <div class="bar-row">
        <span style="width:110px;color:#e74c3c;font-weight:700;">Uscite: ${outVal}M</span>
        <div class="bar-track"><div class="bar-fill-out" style="width:${outPct}%;"></div></div>
      </div>
      <div class="muted-note" style="margin-top:4px;">
        Bilancio: <strong style="color:${balance >= 0 ? "#2ecc71" : "#e74c3c"};">${balance >= 0 ? "+" : ""}${balance}M (${balance >= 0 ? "Utile" : "Perdita"})</strong>
      </div>
    `;
    renderTeamLedgerSection(team);
  }

  const squadWages = squad.reduce((s, p) => s + Number(p.wage || 0), 0);
  const wagesEl = document.getElementById("wagesReadout");
  if (wagesEl) wagesEl.textContent = `Stipendi prima squadra: ${squadWages}M (si sommano a stipendio allenatore e primavera all'invio)`;
  const dateEl = document.getElementById("fiveMatchesDate");
  if (dateEl && !dateEl.value) {
    dateEl.value = new Date().toISOString().slice(0, 10);
  }

  renderTrainingPreviews(team.id);

  const u21InSquadCount = getFirstTeamU21Count(team.id);
  const maxU21InSquad = getMaxFirstTeamU21Slots(team);

  const squadListsEl = document.getElementById("opSquadLists");
  if (squadListsEl) {
    squadListsEl.innerHTML = `
      <div>
        <h4>Prima Squadra <span class="tag-pill" style="margin-left:6px;">Under-21: ${u21InSquadCount}/${maxU21InSquad}</span></h4>
        <div class="stack-list">
          ${squad
            .map((p) => {
              const cost = getSquadMoveCost(p.value);
              const canMove = Number(p.age) <= 21;
              return `<div class="sub-box">
                <strong>[${p.role || "C"}] ${p.name}</strong> (${p.age}a) • Val. ${p.value}M • Stip. ${p.wage}M
                <div style="margin-top:8px;">
                  ${
                    canMove
                      ? `<button type="button" class="btn-secondary" onclick="movePlayerArea(${p.id}, 'academy')">Invia in Primavera (${cost}M)</button>`
                      : `<span class="muted-note">Over-21: non spostabile in Primavera</span>`
                  }
                </div>
              </div>`;
            })
            .join("") || `<p class="muted-note">Nessun giocatore in prima squadra.</p>`}
        </div>
      </div>
      <div>
        <h4>Accademia (Primavera)</h4>
        <div class="stack-list">
          ${academy
            .map((p) => {
              const cost = getSquadMoveCost(p.value);
              const canMove = Number(p.age) <= 21;
              return `<div class="sub-box">
                <strong>[${p.role || "C"}] ${p.name}</strong> (${p.age}a) • Val. ${p.value}M • Stip. ${p.wage}M
                <div style="margin-top:8px;">
                  ${
                    canMove
                      ? `<button type="button" class="btn-primary" onclick="movePlayerArea(${p.id}, 'squad')">Porta in Prima Squadra (${cost}M)</button>`
                      : `<span class="muted-note">Over-21: non spostabile</span>`
                  }
                </div>
              </div>`;
            })
            .join("") || `<p class="muted-note">Nessun giocatore in accademia.</p>`}
        </div>
      </div>
    `;
  }

  const facEl = document.getElementById("facilitiesGrid");
  if (facEl) {
    facEl.innerHTML = Object.entries(FACILITY_LEVEL_CONFIG)
      .map(([key, cfg]) => {
        const lv = team.structures[key] || 1;
        const nextLv = Math.min(5, lv + 1);
        const isMax = lv >= 5;
        const nextInfo = cfg.levels[nextLv];
        return `
          <div class="feed-item">
            <strong>${cfg.label} — Livello ${lv} / 5</strong>
            <p class="muted-note" style="margin-top:6px;">Attuale: ${cfg.levels[lv].bonus}</p>
            <p class="muted-note" style="margin-top:4px;">${isMax ? "Livello massimo raggiunto" : `Prossimo (Lv.${nextLv}): ${nextInfo.bonus} — Costo: ${nextInfo.cost}M`}</p>
            <button type="button" class="btn-primary" style="margin-top:10px;" ${isMax ? "disabled" : ""} onclick="upgradeStructure('${team.id}', '${key}', ${nextInfo.cost})">
              ${isMax ? "Livello 5 (Max)" : `Migliora a Lv.${nextLv} (${nextInfo.cost}M)`}
            </button>
          </div>`;
      })
      .join("");
  }
}

window.movePlayerArea = function (playerId, targetArea) {
  const player = state.playersList.find((p) => p.id === playerId);
  if (!player || Number(player.age) > 21) return;
  const team = state.teams.find((t) => t.id === player.teamId);
  if (!team) return;

  const currentArea = player.area || "squad";
  if (targetArea === "squad" && currentArea !== "squad") {
    const usedU21 = getFirstTeamU21Count(team.id);
    const maxU21 = getMaxFirstTeamU21Slots(team);
    if (usedU21 >= maxU21) {
      alert(`Limite slot Under-21 in Prima Squadra raggiunto (${usedU21}/${maxU21}). Potenzia l'Accademia a Lv.3 per 4 slot o a Lv.5 per 5 slot.`);
      return;
    }
  }

  const fee = getSquadMoveCost(player.value);
  if (team.funds.acquisti < fee) {
    alert(`Fondo Acquisti insufficiente: servono ${fee}M.`);
    return;
  }

  team.funds.acquisti = Number((team.funds.acquisti - fee).toFixed(2));
  team.ledger.uscite = Number((team.ledger.uscite + fee).toFixed(2));
  player.area = targetArea;
  const inU21 = state.under21List.find((x) => x.id === playerId);
  if (inU21) inU21.area = targetArea;
  const inRosa = state.rosaList.find((x) => x.id === playerId);
  if (inRosa) inRosa.area = targetArea;

  saveState();
  renderAll();
};

window.upgradeStructure = function (teamId, key, cost) {
  const team = state.teams.find((t) => t.id === teamId);
  if (!team || team.structures[key] >= 5) return;
  team.funds = team.funds || { acquisti: 0, ingaggi: 0, societa: 0 };
  team.ledger = team.ledger || { entrate: 0, uscite: 0 };
  if (Number(team.funds.societa || 0) < Number(cost || 0)) {
    alert("Fondo Societa insufficiente per il miglioramento.");
    return;
  }
  const realCost = Number(cost || 0);
  team.funds.societa = Number((Number(team.funds.societa || 0) - realCost).toFixed(2));
  team.ledger.uscite = Number((Number(team.ledger.uscite || 0) + realCost).toFixed(2));
  team.structures[key] += 1;
  state.ledgerEntries = state.ledgerEntries || [];
  state.ledgerEntries.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    typeKey: "spese",
    typeLabel: "Spese",
    side: "uscite",
    amount: realCost,
    note: `Potenziamento ${FACILITY_LEVEL_CONFIG[key]?.label || key} Lv.${team.structures[key]} (Fondo Società)`,
    date: new Date().toLocaleDateString("it-IT")
  });
  saveState();
  renderAll();
};

document.getElementById("fundTransferForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const fromKey = document.getElementById("fromFundSelect").value;
  const toKey = document.getElementById("toFundSelect").value;
  const amount = parseFloat(document.getElementById("fundTransferAmount").value);
  const msg = document.getElementById("fundTransferMsg");

  if (fromKey === toKey || !amount || amount <= 0) return;
  const team = state.teams.find((t) => t.id === activeOpTeamId);
  if (team.funds[fromKey] < amount) {
    msg.textContent = "Fondi insufficienti nel fondo di partenza.";
    return;
  }

  team.funds[fromKey] = Number((team.funds[fromKey] - amount).toFixed(2));
  team.funds[toKey] = Number((team.funds[toKey] + amount).toFixed(2));
  saveState();
  e.target.reset();
  msg.textContent = `Trasferiti ${amount}M da ${fromKey} a ${toKey}.`;
  renderZonaOperativa();
});

document.getElementById("ledgerEntryForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const kind = document.getElementById("ledgerKind").value;
  const amount = parseFloat(document.getElementById("ledgerAmount").value);
  if (!amount || amount <= 0) return;
  const team = state.teams.find((t) => t.id === activeOpTeamId);
  if (!team) return;
  const side = kind === "entrate" ? "entrate" : "uscite";
  applyLedgerEntryToTeam(
    team,
    side,
    amount,
    side === "entrate" ? "incassi" : "spese",
    side === "entrate" ? "Incassi" : "Spese",
    side === "entrate" ? "Entrata rapida" : "Uscita rapida"
  );
  saveState();
  e.target.reset();
  renderZonaOperativa();
});

document.getElementById("fiveMatchesForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const team = state.teams.find((t) => t.id === activeOpTeamId) || state.teams[0];
  if (!team) return;
  const dateVal = document.getElementById("fiveMatchesDate").value;
  const blockVal = document.getElementById("fiveMatchesBlock").value.trim();
  const coachWage = Number(document.getElementById("coachWageInput").value || 0);
  const academyWage = Number(document.getElementById("academyWageInput").value || 0);
  const docLink = document.getElementById("wagesDocLink").value.trim();
  const squadWages = getTeamSquad(team.id).reduce((s, p) => s + Number(p.wage || 0), 0);
  const totalWages = Number((squadWages + coachWage + academyWage).toFixed(2));

  state.submissions.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    date: dateVal,
    block: blockVal,
    squadWages,
    coachWage,
    academyWage,
    totalWages,
    entrate: team.ledger.entrate,
    uscite: team.ledger.uscite,
    docLink,
    status: "pending"
  });
  saveState();
  const fb = document.getElementById("fiveMatchesFeedback");
  if (fb) fb.textContent = `Bilancio (${blockVal}) inviato: totale stipendi ${totalWages}M (in attesa approvazione Admin).`;
  renderSubmissions();
});

// --- LISTONI (Rosa e Under-21 separati + bottone Salva listone) ---
document.querySelectorAll("#listoniTabs .filter-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeListoniTab = btn.dataset.tab;
    document.querySelectorAll("#listoniTabs .filter-chip").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const fBar = document.getElementById("playerTeamFilterBar");
    if (fBar) fBar.style.display = activeListoniTab === "allenatori" ? "none" : "flex";
    renderListoni();
  });
});

document.getElementById("playerTeamFilter")?.addEventListener("change", renderListoni);

function getTeamName(teamId) {
  if (!teamId) return "Svincolato";
  return state.teams.find((t) => t.id === teamId)?.name || "Svincolato";
}

window.saveListoniManual = function () {
  saveState();
  const statusEl = document.getElementById("listoniSaveStatus");
  if (statusEl) {
    statusEl.textContent = "Listone salvato!";
    setTimeout(() => {
      if (statusEl) statusEl.textContent = "";
    }, 2500);
  }
};

function renderListoni() {
  const wrap = document.getElementById("listoniContent");
  if (!wrap) return;
  const isAdmin = state.role === "admin";
  syncAllPlayersCache();

  const saveBarHtml = isAdmin
    ? `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
        <button type="button" class="btn-primary" onclick="saveListoniManual()">Salva listone</button>
        <span id="listoniSaveStatus" class="muted-note" style="color:#2ecc71;font-weight:600;"></span>
      </div>`
    : "";

  if (activeListoniTab === "allenatori") {
    wrap.innerHTML = `
      ${saveBarHtml}
      <table>
        <thead>
          <tr><th>Cognome e Nome</th><th>Fascia</th><th>Stipendio</th><th>Moduli</th><th>Bonus / ID</th></tr>
        </thead>
        <tbody>
          ${state.coachesList
            .map(
              (c, idx) => `
            <tr>
              <td>${isAdmin ? `<input value="${c.name}" onchange="editCoach(${idx}, 'name', this.value)" />` : `<strong>${c.name}</strong>`}</td>
              <td>${
                isAdmin
                  ? `<select onchange="editCoach(${idx}, 'tier', this.value)">
                      <option value="Top" ${c.tier === "Top" ? "selected" : ""}>Top</option>
                      <option value="Media" ${c.tier === "Media" ? "selected" : ""}>Media</option>
                      <option value="Medio" ${c.tier === "Medio" ? "selected" : ""}>Medio</option>
                      <option value="Bassa" ${c.tier === "Bassa" ? "selected" : ""}>Basso</option>
                    </select>`
                  : c.tier
              }</td>
              <td>${isAdmin ? `<input type="number" step="0.1" value="${c.wage}" onchange="editCoach(${idx}, 'wage', this.value)" />` : `${c.wage}M`}</td>
              <td>${isAdmin ? `<input value="${c.systems}" onchange="editCoach(${idx}, 'systems', this.value)" />` : c.systems}</td>
              <td>${isAdmin ? `<input value="${c.bonus}" onchange="editCoach(${idx}, 'bonus', this.value)" />` : c.bonus}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
    return;
  }

  const teamFilter = document.getElementById("playerTeamFilter")?.value || "ALL";
  const sourceList = getActivePlayerList();
  const rows = sourceList.filter((p) => {
    return teamFilter === "ALL" ? true : teamFilter === "FREE" ? !p.teamId : p.teamId === teamFilter;
  });

  wrap.innerHTML = `
    ${saveBarHtml}
    <table>
      <thead>
        <tr><th>Cognome e Nome</th><th>Ruolo</th><th>Eta</th><th>Valore</th><th>Stipendio</th><th>Squadra</th></tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (p) => `
          <tr>
            <td>
              ${isAdmin ? `<input value="${p.name}" onchange="editPlayer(${p.id}, 'name', this.value)" />` : `<strong>${p.name}</strong>`}
              <div class="muted-note" style="font-size:0.78rem;margin-top:3px;">Squadra: ${getTeamName(p.teamId)}</div>
            </td>
            <td>${
              isAdmin
                ? `<input style="width:74px;" value="${p.role || "C"}" onchange="editPlayer(${p.id}, 'role', this.value)" />`
                : `<span class="tag-pill">${p.role || "C"}</span>`
            }</td>
            <td>${isAdmin ? `<input type="number" style="width:70px;" value="${p.age}" onchange="editPlayer(${p.id}, 'age', this.value)" />` : p.age}</td>
            <td>${isAdmin ? `<input type="number" step="0.5" style="width:85px;" value="${p.value}" onchange="editPlayer(${p.id}, 'value', this.value)" />` : `${p.value}M`}</td>
            <td>${isAdmin ? `<input type="number" step="0.05" style="width:85px;" value="${p.wage}" onchange="editPlayer(${p.id}, 'wage', this.value)" />` : `${p.wage}M`}</td>
            <td>
              ${
                isAdmin
                  ? `<select onchange="editPlayer(${p.id}, 'teamId', this.value)">
                      <option value="">Svincolato</option>
                      ${state.teams.map((t) => `<option value="${t.id}" ${p.teamId === t.id ? "selected" : ""}>${t.name}</option>`).join("")}
                    </select>`
                  : getTeamName(p.teamId)
              }
            </td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
}

window.editPlayer = function (id, field, val) {
  if (state.role !== "admin") return;
  const targetList = getActivePlayerList();
  const p = targetList.find((x) => x.id === id);
  if (!p) return;
  if (field === "age" || field === "value" || field === "wage") p[field] = Number(val);
  else if (field === "role") p[field] = String(val || "C").trim();
  else p[field] = val;
  saveState();
  renderAll();
};

window.editCoach = function (idx, field, val) {
  if (state.role !== "admin") return;
  const c = state.coachesList[idx];
  if (!c) return;
  c[field] = field === "wage" ? Number(val) : val;
  saveState();
  renderListoni();
};

document.getElementById("createPlayerForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!requireAdminAction("Solo l'Admin puo creare giocatori.")) return;
  const age = Number(document.getElementById("newPlAge").value);
  const newPlayer = {
    id: Date.now(),
    name: document.getElementById("newPlName").value.trim(),
    role: (document.getElementById("newPlRole")?.value || "C").trim(),
    age,
    value: Number(document.getElementById("newPlVal")?.value || 0),
    wage: Number(document.getElementById("newPlWage").value),
    teamId: document.getElementById("newPlTeam").value,
    area: activeListoniTab === "under21" ? "academy" : "squad"
  };
  if (activeListoniTab === "under21") state.under21List.push(newPlayer);
  else state.rosaList.push(newPlayer);
  saveState();
  e.target.reset();
  renderAll();
});

document.getElementById("createCoachForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!requireAdminAction("Solo l'Admin puo creare allenatori.")) return;
  state.coachesList.push({
    id: Date.now(),
    name: document.getElementById("newCoachName").value.trim(),
    tier: document.getElementById("newCoachTier").value,
    wage: Number(document.getElementById("newCoachWage").value),
    systems: document.getElementById("newCoachSystems").value.trim(),
    bonus: document.getElementById("newCoachBonus").value.trim()
  });
  saveState();
  e.target.reset();
  renderListoni();
});

function pickField(normRow, keys, fallback) {
  for (const k of keys) {
    const val = normRow[k];
    if (val !== undefined && val !== null && String(val).trim() !== "") return val;
  }
  return fallback;
}

function parseNum(val, fallback) {
  const cleaned = String(val ?? "").replace(",", ".").replace(/[^\d.-]/g, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function buildFullName(norm) {
  const direct = String(pickField(norm, ["cognome_nome", "cognome nome", "nome e cognome", "giocatore", "allenatore", "mister", "nome"], "")).trim();
  const last = String(pickField(norm, ["cognome", "last name", "surname"], "")).trim();
  if (last && direct && !direct.toLowerCase().startsWith(last.toLowerCase())) {
    return `${last} ${direct}`.trim();
  }
  return direct || last;
}

function cleanModulesText(raw) {
  return String(raw || "")
    .split(",")
    .map((m) => m.trim().replace(/^'+/, ""))
    .filter(Boolean)
    .join(", ");
}

document.getElementById("excelPlayersInput")?.addEventListener("change", (e) => {
  if (!requireAdminAction("Solo l'Admin puo importare file Excel nei listoni.")) { e.target.value = ""; return; }
  const inputEl = e.target;
  const file = inputEl.files[0];
  if (!file || typeof XLSX === "undefined") return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const wb = XLSX.read(evt.target.result, { type: "array" });
      const sheetName = wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });
      const targetTab = activeListoniTab === "under21" ? "under21" : "giocatori";
      const parsedPlayers = rows
        .map((r, i) => {
          const norm = {};
          Object.entries(r).forEach(([k, v]) => {
            norm[String(k).trim().toLowerCase()] = v;
          });
          const name = buildFullName(norm);
          if (!name) return null;
          const role = String(pickField(norm, ["ruolo", "r", "posizione", "pos", "role"], "C")).trim();
          const age = Math.round(parseNum(pickField(norm, ["eta", "età", "anni", "age"], targetTab === "under21" ? 20 : 25), targetTab === "under21" ? 20 : 25));
          const rawVal = parseNum(pickField(norm, ["valore", "value"], NaN), NaN);
          const quot = parseNum(pickField(norm, ["quotazione", "qt", "val"], 0), 0);
          const value = Number.isFinite(rawVal) ? rawVal : 0;
          const rawWage = parseNum(pickField(norm, ["stipendio richiesto", "stipendio", "ingaggio", "wage"], NaN), NaN);
          const wage = Number.isFinite(rawWage) ? rawWage : calcWageByQuote(quot);
          return {
            id: Date.now() + i,
            name,
            role,
            age,
            value,
            wage,
            teamId: "",
            area: targetTab === "under21" ? "academy" : "squad"
          };
        })
        .filter(Boolean);
      if (parsedPlayers.length) {
        if (targetTab === "under21") state.under21List = parsedPlayers;
        else state.rosaList = parsedPlayers;
        activeListoniTab = targetTab;
        document.querySelectorAll("#listoniTabs .filter-chip").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeListoniTab));
        const fBar = document.getElementById("playerTeamFilterBar");
        if (fBar) fBar.style.display = "flex";
        saveState();
        renderAll();
      }
    } finally {
      inputEl.value = "";
    }
  };
  reader.readAsArrayBuffer(file);
});

document.getElementById("excelCoachesInput")?.addEventListener("change", (e) => {
  if (!requireAdminAction("Solo l'Admin puo importare file Excel nei listoni.")) { e.target.value = ""; return; }
  const inputEl = e.target;
  const file = inputEl.files[0];
  if (!file || typeof XLSX === "undefined") return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const wb = XLSX.read(evt.target.result, { type: "array" });
      const sheetName = wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "" });
      const parsedCoaches = rows
        .map((r, i) => {
          const norm = {};
          Object.entries(r).forEach(([k, v]) => {
            norm[String(k).trim().toLowerCase()] = v;
          });
          const name = buildFullName(norm);
          if (!name) return null;
          const tier = String(pickField(norm, ["fascia", "tier", "livello"], "Medio")).trim();
          const rawWage = parseNum(pickField(norm, ["stipendio", "ingaggio", "wage"], 6), 6);
          const wage = rawWage >= 10000 ? Number((rawWage / 1000000).toFixed(2)) : rawWage;
          const systems = cleanModulesText(pickField(norm, ["moduli", "modulo", "systems"], "4-3-3"));
          const bonus = String(pickField(norm, ["bonus", "abilita", "abilità", "id"], "-")).trim();
          return { id: Date.now() + i, name, tier, wage, systems, bonus };
        })
        .filter(Boolean);
      if (parsedCoaches.length) {
        state.coachesList = parsedCoaches;
        activeListoniTab = "allenatori";
        document.querySelectorAll("#listoniTabs .filter-chip").forEach((b) => b.classList.toggle("active", b.dataset.tab === "allenatori"));
        const fBar = document.getElementById("playerTeamFilterBar");
        if (fBar) fBar.style.display = "none";
        saveState();
        renderListoni();
      }
    } finally {
      inputEl.value = "";
    }
  };
  reader.readAsArrayBuffer(file);
});

// --- REGOLAMENTO ---
function renderRules() {
  const el = document.getElementById("rulesContainer");
  if (!el) return;
  el.innerHTML = `<pre style="white-space:pre-wrap;font-family:inherit;margin:0;line-height:1.55;">${state.rulesText}</pre>`;
}

document.getElementById("docxUploadInput")?.addEventListener("change", (e) => {
  if (state.role !== "admin") {
    e.target.value = "";
    return;
  }
  const file = e.target.files[0];
  if (!file || typeof mammoth === "undefined") return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    mammoth.extractRawText({ arrayBuffer: evt.target.result }).then((res) => {
      state.rulesText = res.value || state.rulesText;
      saveState();
      renderRules();
    });
  };
  reader.readAsArrayBuffer(file);
});

// --- ALBO D'ORO ---
function getCandidateOptions(targetType) {
  if (targetType === "team") return state.teams.map((t) => t.name);
  if (targetType === "player") return state.playersList.map((p) => p.name);
  return state.participants.map((p) => p.name);
}

function renderAlbo() {
  const isAdmin = state.role === "admin";
  const grid = document.getElementById("alboGrid");
  if (!grid) return;

  let adminBar = document.getElementById("alboAdminClearBar");
  if (isAdmin) {
    if (!adminBar) {
      adminBar = document.createElement("div");
      adminBar.id = "alboAdminClearBar";
      adminBar.style.display = "flex";
      adminBar.style.flexWrap = "wrap";
      adminBar.style.gap = "8px";
      adminBar.style.marginBottom = "14px";
      grid.insertAdjacentElement("beforebegin", adminBar);
    }
    adminBar.style.display = "flex";
    adminBar.innerHTML = `
      <button type="button" class="btn-ghost" onclick="clearAlboByType('team')">Elimina squadre</button>
      <button type="button" class="btn-ghost" onclick="clearAlboByType('player')">Elimina giocatori</button>
      <button type="button" class="btn-ghost" onclick="clearAlboByType('participant')">Elimina partecipanti</button>
      <button type="button" class="btn-secondary" onclick="clearAlboByType('ALL')">Svuota tutto l'Albo</button>
    `;
  } else if (adminBar) {
    adminBar.style.display = "none";
  }

  grid.innerHTML = ALBO_CATEGORIES.map((cat) => {
    const wins = state.alboWins.filter((w) => w.categoryId === cat.id);
    const options = getCandidateOptions(cat.targetType);
    const typeLabel = cat.targetType === "team" ? "Squadra" : cat.targetType === "player" ? "Giocatore" : "Partecipante";
    const bgUrl = state.alboImages[cat.id] || "";

    return `
      <div class="albo-tile" style="${bgUrl ? `background-image:url('${bgUrl}');` : ""}">
        <div class="albo-tile-overlay">
          <div>
            <span class="tag-pill">${typeLabel}</span>
            <h3 style="margin:8px 0 8px;">${cat.title}</h3>
            <div class="stack-list">
              ${
                wins.length
                  ? wins.map((w) => `<div class="sub-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><span><strong>${w.season}</strong>: ${w.winner}</span>${isAdmin ? `<button type="button" class="btn-ghost" style="padding:2px 6px;font-size:0.75rem;" onclick="deleteAlboWin(${w.id})">×</button>` : ""}</div>`).join("")
                  : `<p class="muted-note">Nessun vincitore registrato.</p>`
              }
            </div>
          </div>
          ${
            isAdmin
              ? `<div class="stack-form">
                  <label class="btn-ghost file-upload-btn" style="padding:4px 8px;font-size:0.78rem;">
                    Foto / Sfondo premio
                    <input type="file" accept="image/*" hidden onchange="uploadAlboBg(event, '${cat.id}')" />
                  </label>
                  <form class="stack-form" onsubmit="addAlboWin(event, '${cat.id}')">
                    <input type="text" name="season" placeholder="Stagione (es. 2025/26)" required />
                    <select name="winner">${options.map((o) => `<option value="${o}">${o}</option>`).join("")}</select>
                    <button type="submit" class="btn-secondary">Assegna</button>
                  </form>
                </div>`
              : ""
          }
        </div>
      </div>`;
  }).join("");
}

window.uploadAlboBg = async function (e, categoryId) {
  if (state.role !== "admin") return;
  const file = e.target.files[0];
  if (!file) return;
  const url = await uploadImageToStorage(file, "albo");
  if (!url) return;
  state.alboImages[categoryId] = url;
  saveState();
  renderAlbo();
  e.target.value = "";
};

window.addAlboWin = function (e, categoryId) {
  e.preventDefault();
  if (state.role !== "admin") return;
  const season = e.target.season.value.trim();
  const winner = e.target.winner.value;
  if (!season || !winner) return;
  state.alboWins.unshift({ id: Date.now(), categoryId, season, winner });
  saveState();
  renderAlbo();
};

window.deleteAlboWin = function (winId) {
  if (state.role !== "admin") return;
  state.alboWins = state.alboWins.filter((w) => w.id !== winId);
  saveState();
  renderAlbo();
};

window.clearAlboByType = function (targetType) {
  if (state.role !== "admin") return;
  const labels = {
    team: "tutte le squadre",
    player: "tutti i giocatori",
    participant: "tutti i partecipanti",
    ALL: "tutti i record (squadre, giocatori e partecipanti)"
  };
  const label = labels[targetType] || "questi record";
  if (!confirm(`Vuoi eliminare ${label} dall'Albo d'Oro?`)) return;
  if (targetType === "ALL") {
    state.alboWins = [];
  } else {
    const validCatIds = new Set(ALBO_CATEGORIES.filter((c) => c.targetType === targetType).map((c) => c.id));
    state.alboWins = state.alboWins.filter((w) => !validCatIds.has(w.categoryId));
  }
  saveState();
  renderAlbo();
};

// --- ZONA ADMIN ---
// Configurazione interna sicurezza
const ADMIN_ACCESS_PIN = "Filippo,king-29";


function renderParticipantsRoles() {
  renderAdminAccessRequestsPanel();
  const el = document.getElementById("participantsRolesList");
  if (!el) return;
  el.innerHTML = state.participants
    .map(
      (p, idx) => {
        const assignedTeam = getAssignedTeamForParticipant(p, null);
        const online = isParticipantOnline(p, idx);
        return `
        <div class="sub-box" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="display:inline-flex;align-items:center;gap:8px;">
            ${renderPresenceDotHtml(online)}
            <span>${p.name}</span>
          </span>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <select onchange="changeParticipantAssignedTeam(${idx}, this.value)" title="Squadra Zona Operativa">
              ${(state.teams || [])
                .map((t) => `<option value="${t.id}" ${t.id === assignedTeam ? "selected" : ""}>${t.name}</option>`)
                .join("")}
            </select>
            <label class="inline-field">
              <input type="checkbox" ${p.isAdmin ? "checked" : ""} onchange="toggleParticipantAdmin(${idx}, this.checked)" />
              Admin
            </label>
          </div>
        </div>`;
      }
    )
    .join("");
}

window.toggleParticipantAdmin = function (idx, checked) {
  if (state.role !== "admin") return;
  const target = state.participants?.[idx];
  if (!target) return;
  target.isAdmin = Boolean(checked);
  const dev = getLocalDeviceParticipant();
  const isCurrentDevice =
    dev &&
    ((dev.participantId && String(dev.participantId) === String(target.id)) ||
      (dev.name && String(dev.name).trim().toLowerCase() === String(target.name || "").trim().toLowerCase()));
  if (isCurrentDevice) {
    if (target.isAdmin) {
      setAdminUnlocked(true);
      state.role = "admin";
    } else {
      setAdminUnlocked(false);
      state.role = "allenatore";
      if (target.teamId) activeOpTeamId = target.teamId;
    }
  }
  saveState();
  renderAll();
};

function syncTeamEditorSelector() {
  const sel = document.getElementById("editTeamSelector");
  if (!sel) return;
  const prev = sel.value || "__NEW__";
  sel.innerHTML = `<option value="__NEW__">+ Crea nuova squadra</option>`;
  state.teams.forEach((t) => sel.appendChild(new Option(t.name, t.id)));
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : (state.teams[0]?.id || "__NEW__");
  loadTeamIntoEditor(sel.value);
}

function loadTeamIntoEditor(val) {
  const delBtn = document.getElementById("deleteTeamBtn");
  if (!delBtn) return;
  if (val === "__NEW__") {
    document.getElementById("edTeamName").value = "";
    document.getElementById("edTeamDirectors").value = "";
    document.getElementById("edTeamCoach").value = "";
    document.getElementById("edTeamKit").value = "";
    document.getElementById("edTeamStadium").value = "";
    document.getElementById("edTeamCapacity").value = 20000;
    document.getElementById("edFundAcquisti").value = 200;
    document.getElementById("edFundIngaggi").value = 200;
    document.getElementById("edFundSocieta").value = 100;
    document.getElementById("edLedgerEntrate").value = 0;
    document.getElementById("edLedgerUscite").value = 0;
    document.getElementById("edLvStadio").value = 1;
    document.getElementById("edLvAllenamento").value = 1;
    document.getElementById("edLvAccademia").value = 1;
    delBtn.style.display = "none";
    return;
  }
  const t = state.teams.find((x) => x.id === val);
  if (!t) return;
  delBtn.style.display = "inline-block";
  document.getElementById("edTeamName").value = t.name;
  document.getElementById("edTeamDirectors").value = t.directors;
  document.getElementById("edTeamCoach").value = t.coach;
  document.getElementById("edTeamKit").value = t.kit;
  document.getElementById("edTeamStadium").value = t.stadium;
  document.getElementById("edTeamCapacity").value = t.capacity;
  document.getElementById("edFundAcquisti").value = t.funds.acquisti;
  document.getElementById("edFundIngaggi").value = t.funds.ingaggi;
  document.getElementById("edFundSocieta").value = t.funds.societa;
  document.getElementById("edLedgerEntrate").value = t.ledger.entrate;
  document.getElementById("edLedgerUscite").value = t.ledger.uscite;
  document.getElementById("edLvStadio").value = t.structures.stadio;
  document.getElementById("edLvAllenamento").value = t.structures.allenamento;
  document.getElementById("edLvAccademia").value = t.structures.accademia;
}

document.getElementById("editTeamSelector")?.addEventListener("change", (e) => loadTeamIntoEditor(e.target.value));

function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    if (!file) return resolve("");
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(file);
  });
}

document.getElementById("teamEditorForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.role !== "admin") return;
  const selVal = document.getElementById("editTeamSelector").value;
  const crestUrl = await uploadImageToStorage(document.getElementById("edTeamCrestFile").files[0], "teams/crests");
  const kitImgUrl = await uploadImageToStorage(document.getElementById("edTeamKitImgFile").files[0], "teams/kits");
  const clampLv = (v) => Math.max(1, Math.min(5, Number(v || 1)));

  if (selVal === "__NEW__") {
    const name = document.getElementById("edTeamName").value.trim();
    const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
    state.teams.push({
      id,
      name,
      directors: document.getElementById("edTeamDirectors").value.trim(),
      coach: document.getElementById("edTeamCoach").value.trim(),
      kit: document.getElementById("edTeamKit").value.trim(),
      stadium: document.getElementById("edTeamStadium").value.trim(),
      capacity: Number(document.getElementById("edTeamCapacity").value || 0),
      crest: crestUrl,
      kitImg: kitImgUrl,
      sanctions: [],
      funds: {
        acquisti: Number(document.getElementById("edFundAcquisti").value || 0),
        ingaggi: Number(document.getElementById("edFundIngaggi").value || 0),
        societa: Number(document.getElementById("edFundSocieta").value || 0)
      },
      ledger: {
        entrate: Number(document.getElementById("edLedgerEntrate").value || 0),
        uscite: Number(document.getElementById("edLedgerUscite").value || 0)
      },
      structures: {
        stadio: clampLv(document.getElementById("edLvStadio").value),
        allenamento: clampLv(document.getElementById("edLvAllenamento").value),
        accademia: clampLv(document.getElementById("edLvAccademia").value)
      }
    });
    selectedCrestId = id;
    activeOpTeamId = id;
    document.getElementById("editTeamSelector").value = id;
  } else {
    const t = state.teams.find((x) => x.id === selVal);
    if (t) {
      t.name = document.getElementById("edTeamName").value.trim();
      t.directors = document.getElementById("edTeamDirectors").value.trim();
      t.coach = document.getElementById("edTeamCoach").value.trim();
      t.kit = document.getElementById("edTeamKit").value.trim();
      t.stadium = document.getElementById("edTeamStadium").value.trim();
      t.capacity = Number(document.getElementById("edTeamCapacity").value || 0);
      t.funds.acquisti = Number(document.getElementById("edFundAcquisti").value || 0);
      t.funds.ingaggi = Number(document.getElementById("edFundIngaggi").value || 0);
      t.funds.societa = Number(document.getElementById("edFundSocieta").value || 0);
      t.ledger.entrate = Number(document.getElementById("edLedgerEntrate").value || 0);
      t.ledger.uscite = Number(document.getElementById("edLedgerUscite").value || 0);
      t.structures.stadio = clampLv(document.getElementById("edLvStadio").value);
      t.structures.allenamento = clampLv(document.getElementById("edLvAllenamento").value);
      t.structures.accademia = clampLv(document.getElementById("edLvAccademia").value);
      if (crestUrl) t.crest = crestUrl;
      if (kitImgUrl) t.kitImg = kitImgUrl;
    }
  }

  document.getElementById("edTeamCrestFile").value = "";
  document.getElementById("edTeamKitImgFile").value = "";
  saveState();
  renderAll();
});

document.getElementById("deleteTeamBtn")?.addEventListener("click", () => {
  if (state.role !== "admin") return;
  const selVal = document.getElementById("editTeamSelector").value;
  if (selVal === "__NEW__") return;
  state.teams = state.teams.filter((t) => t.id !== selVal);
  [...(state.rosaList || []), ...(state.under21List || [])].forEach((p) => {
    if (p.teamId === selVal) p.teamId = "";
  });
  selectedCrestId = state.teams[0]?.id || "";
  activeOpTeamId = state.teams[0]?.id || "";
  document.getElementById("editTeamSelector").value = "__NEW__";
  saveState();
  renderAll();
});

document.getElementById("adminFileLinkForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  state.directFileLink = {
    label: document.getElementById("adminFileLinkLabel").value.trim(),
    url: document.getElementById("adminFileLinkUrl").value.trim()
  };
  saveState();
  renderDirectFileLink();
});

function renderDirectFileLink() {
  const wrap = document.getElementById("adminSavedFileLink");
  if (!wrap) return;
  if (!state.directFileLink.url) {
    wrap.innerHTML = `<p class="muted-note">Nessun collegamento impostato.</p>`;
    return;
  }
  wrap.innerHTML = `<a href="${state.directFileLink.url}" target="_blank" rel="noopener" class="btn-secondary" style="text-decoration:none;display:inline-block;">Apri: ${state.directFileLink.label || state.directFileLink.url}</a>`;
}

document.getElementById("sanctionForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.role !== "admin") return;
  const team = state.teams.find((t) => t.id === document.getElementById("sanctionTeamSelect").value);
  const label = document.getElementById("sanctionLabelInput").value.trim();
  if (!team || !label) return;
  team.sanctions = team.sanctions || [];
  team.sanctions.push(label);
  document.getElementById("sanctionLabelInput").value = "";
  saveState();
  renderSanctionsOverview();
  renderTeamsSection();
});

window.removeSanction = function (teamId, idx) {
  if (state.role !== "admin") return;
  const team = state.teams.find((t) => t.id === teamId);
  if (!team || !team.sanctions) return;
  team.sanctions.splice(idx, 1);
  saveState();
  renderSanctionsOverview();
  renderTeamsSection();
};

// Aggiungi o rimuovi soldi alle squadre nei 3 fondi (quadrante rosso sanzioni)
window.adjustTeamFundFromSanctions = function (e) {
  e.preventDefault();
  if (!requireAdminAction("Solo l'Admin può aggiungere o rimuovere soldi dai fondi.")) return;

  const teamId = document.getElementById("sancFundTeamSelect")?.value || "";
  const fundKey = document.getElementById("sancFundTypeSelect")?.value || "acquisti";
  const opMode = document.getElementById("sancFundModeSelect")?.value || "add";
  const amount = parseFloat(document.getElementById("sancFundAmountInput")?.value || "0");
  const note = (document.getElementById("sancFundNoteInput")?.value || "").trim();
  const fb = document.getElementById("sancFundFeedback");

  const team = state.teams.find((t) => t.id === teamId);
  if (!team || !Number.isFinite(amount) || amount <= 0) return;

  team.funds = team.funds || { acquisti: 0, ingaggi: 0, societa: 0 };
  team.ledger = team.ledger || { entrate: 0, uscite: 0 };
  const rounded = Number(amount.toFixed(2));
  const fundLabels = { acquisti: "Fondo Acquisti", ingaggi: "Fondo Ingaggi", societa: "Fondo Società" };

  if (opMode === "add") {
    team.funds[fundKey] = Number((Number(team.funds[fundKey] || 0) + rounded).toFixed(2));
    team.ledger.entrate = Number((Number(team.ledger.entrate || 0) + rounded).toFixed(2));
    state.ledgerEntries = state.ledgerEntries || [];
    state.ledgerEntries.unshift({
      id: Date.now(),
      teamId: team.id,
      teamName: team.name,
      typeKey: "incassi",
      typeLabel: "Incassi",
      side: "entrate",
      amount: rounded,
      note: note || `+${rounded}M su ${fundLabels[fundKey]}`,
      date: new Date().toLocaleDateString("it-IT")
    });
  } else {
    team.funds[fundKey] = Number((Number(team.funds[fundKey] || 0) - rounded).toFixed(2));
    team.ledger.uscite = Number((Number(team.ledger.uscite || 0) + rounded).toFixed(2));
    state.ledgerEntries = state.ledgerEntries || [];
    state.ledgerEntries.unshift({
      id: Date.now(),
      teamId: team.id,
      teamName: team.name,
      typeKey: "spese",
      typeLabel: "Spese",
      side: "uscite",
      amount: rounded,
      note: note || `-${rounded}M da ${fundLabels[fundKey]}`,
      date: new Date().toLocaleDateString("it-IT")
    });
  }

  saveState();
  renderAll();
  const updatedFb = document.getElementById("sancFundFeedback");
  if (updatedFb) {
    updatedFb.textContent =
      opMode === "add"
        ? `Aggiunti +${rounded}M a ${team.name} (${fundLabels[fundKey]}).`
        : `Rimossi -${rounded}M da ${team.name} (${fundLabels[fundKey]}).`;
  }
};

function renderSanctionsOverview() {
  const wrap = document.getElementById("sanctionsOverviewList");
  if (!wrap) return;

  // Inserisce sopra la lista targhette il box per aggiungere/rimuovere soldi nei 3 fondi
  const sancCard = wrap.closest(".panel-card") || wrap.parentNode;
  if (sancCard) {
    let fundBox = document.getElementById("sanctionsFundAdjustBox");
    if (!fundBox) {
      fundBox = document.createElement("div");
      fundBox.id = "sanctionsFundAdjustBox";
      fundBox.className = "sub-box";
      fundBox.style.marginBottom = "12px";
      wrap.insertAdjacentElement("beforebegin", fundBox);
    }
    const prevTeam = document.getElementById("sancFundTeamSelect")?.value || state.teams[0]?.id || "";
    const prevFund = document.getElementById("sancFundTypeSelect")?.value || "acquisti";
    const prevMode = document.getElementById("sancFundModeSelect")?.value || "add";
    fundBox.innerHTML = `
      <h4 style="margin:0 0 6px;">Gestione Fondi Squadra (Aggiungi / Rimuovi)</h4>
      <p class="muted-note" style="margin:0 0 10px;">Modifica direttamente <strong>Fondo Acquisti</strong>, <strong>Fondo Ingaggi</strong> o <strong>Fondo Società</strong> e aggiorna il bilancio.</p>
      <form onsubmit="adjustTeamFundFromSanctions(event)" class="stack-form">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;">
          <select id="sancFundTeamSelect">
            ${(state.teams || []).map((t) => `<option value="${t.id}" ${t.id === prevTeam ? "selected" : ""}>${t.name}</option>`).join("")}
          </select>
          <select id="sancFundTypeSelect">
            <option value="acquisti" ${prevFund === "acquisti" ? "selected" : ""}>Fondo Acquisti</option>
            <option value="ingaggi" ${prevFund === "ingaggi" ? "selected" : ""}>Fondo Ingaggi</option>
            <option value="societa" ${prevFund === "societa" ? "selected" : ""}>Fondo Società</option>
          </select>
          <select id="sancFundModeSelect">
            <option value="add" ${prevMode === "add" ? "selected" : ""}>+ Aggiungi soldi</option>
            <option value="remove" ${prevMode === "remove" ? "selected" : ""}>- Rimuovi soldi</option>
          </select>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
          <input type="number" id="sancFundAmountInput" step="0.05" min="0.05" placeholder="Importo (M)" required />
          <input type="text" id="sancFundNoteInput" placeholder="Causale / sanzione (opzionale)" />
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <button type="submit" class="btn-primary">Applica su fondo</button>
          <span id="sancFundFeedback" class="muted-note" style="color:#2ecc71;font-weight:600;"></span>
        </div>
      </form>
    `;
  }

  const html = state.teams
    .filter((t) => (t.sanctions || []).length > 0)
    .map(
      (t) => `<div class="sub-box">
        <strong>${t.name}</strong>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
          ${t.sanctions
            .map(
              (s, i) => `<span class="sanction-badge">${s} <button type="button" style="background:none;border:none;color:#fff;cursor:pointer;padding:0;" onclick="removeSanction('${t.id}', ${i})">×</button></span>`
            )
            .join("")}
        </div>
      </div>`
    )
    .join("");
  wrap.innerHTML = html || `<p class="muted-note">Nessuna targhetta sanzione assegnata.</p>`;
  renderAdminLedgerResetSection(wrap);
}

document.getElementById("adminRoleSelect")?.addEventListener("change", (e) => {
  enforceAdminPinOnRoleChange(e.target);
});

document.getElementById("adminThemeForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.role !== "admin") return;
  state.theme.accent = document.getElementById("themeAccentColor").value;
  state.theme.bg = document.getElementById("themeBgColor").value;
  state.theme.leagueName = document.getElementById("adminLeagueName").value.trim() || state.theme.leagueName;
  state.theme.leagueSubtitle = document.getElementById("adminLeagueSubtitle").value.trim() || state.theme.leagueSubtitle;

  const bUrl = await uploadImageToStorage(document.getElementById("adminBannerFile").files[0], "league/banner");
  const lUrl = await uploadImageToStorage(document.getElementById("adminLogoFile").files[0], "league/logo");
  if (bUrl) state.theme.bannerUrl = bUrl;
  if (lUrl) state.theme.logoUrl = lUrl;

  saveState();
  applyRoleAndTheme();
});

function renderSubmissions() {
  const wrap = document.getElementById("adminSubmissionsList");
  if (!wrap) return;
  if (!state.submissions.length) {
    wrap.innerHTML = `<p class="muted-note">Nessun bilancio inviato finora.</p>`;
    return;
  }
  const isAdmin = state.role === "admin";
  wrap.innerHTML = state.submissions
    .map((s) => {
      const status = s.status || "pending";
      const badgeText =
        status === "accepted"
          ? "Accettato"
          : status === "rejected"
          ? "Rifiutato"
          : "In attesa";
      const badgeColor =
        status === "accepted"
          ? "#2ecc71"
          : status === "rejected"
          ? "#e74c3c"
          : "#f39c12";

      const dedDetail =
        status === "accepted"
          ? `<br/><span class="muted-note" style="font-size:0.8rem;">Scalati: ${Number(s.fromWagesFund || 0).toFixed(2)}M da Fondo Ingaggi${
              Number(s.fromSocietyFund || 0) > 0
                ? ` + ${Number(s.fromSocietyFund || 0).toFixed(2)}M da Fondo Societa`
                : ""
            }</span>`
          : "";

      const adminActions =
        isAdmin && status === "pending"
          ? `<div class="action-row" style="margin-top:8px;">
              <button type="button" class="btn-primary" onclick="acceptSubmission(${s.id})">Accetta bilancio</button>
              <button type="button" class="btn-ghost" onclick="rejectSubmission(${s.id})">Rifiuta</button>
            </div>`
          : "";

      return `
      <div class="feed-item">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong>${s.teamName}</strong> — ${s.block} (${s.date})
          <span class="tag-pill" style="border-color:${badgeColor};color:${badgeColor};">${badgeText}</span>
        </div>
        <p class="muted-note" style="margin-top:4px;">
          Stipendi Rosa: ${s.squadWages}M • Allenatore: ${s.coachWage}M • Primavera: ${s.academyWage}M • <strong>Totale: ${s.totalWages}M</strong>
          <br/>Entrate: ${s.entrate}M • Uscite: ${s.uscite}M${s.docLink ? ` • Doc: ${s.docLink}` : ""}
          ${dedDetail}
        </p>
        ${adminActions}
      </div>`;
    })
    .join("");
}

window.acceptSubmission = function (submissionId) {
  if (!requireAdminAction("Solo l'Admin puo accettare i bilanci.")) return;
  const sub = (state.submissions || []).find((s) => Number(s.id) === Number(submissionId));
  if (!sub || sub.status === "accepted") return;

  const team =
    state.teams.find((t) => t.id === sub.teamId) ||
    state.teams.find((t) => t.name === sub.teamName);

  if (!team) {
    alert("Squadra associata al bilancio non trovata.");
    return;
  }

  const totalCost = Number(sub.totalWages || 0);
  team.funds = team.funds || { acquisti: 0, ingaggi: 0, societa: 0 };
  team.ledger = team.ledger || { entrate: 0, uscite: 0 };

  const currentWagesFund = Number(team.funds.ingaggi || 0);
  const currentSocietyFund = Number(team.funds.societa || 0);

  let fromWages = 0;
  let fromSociety = 0;

  if (currentWagesFund >= totalCost) {
    fromWages = totalCost;
    fromSociety = 0;
  } else {
    fromWages = Math.max(0, currentWagesFund);
    const shortfall = Number((totalCost - fromWages).toFixed(2));
    if (currentSocietyFund < shortfall) {
      alert(
        `Fondi insufficienti per ${team.name}: servono ${totalCost.toFixed(2)}M, ma ci sono ${currentWagesFund.toFixed(2)}M sul Fondo Ingaggi e ${currentSocietyFund.toFixed(2)}M sul Fondo Societa.`
      );
      return;
    }
    fromSociety = shortfall;
  }

  team.funds.ingaggi = Number((currentWagesFund - fromWages).toFixed(2));
  team.funds.societa = Number((currentSocietyFund - fromSociety).toFixed(2));
  team.ledger.uscite = Number((Number(team.ledger.uscite || 0) + totalCost).toFixed(2));

  state.ledgerEntries = state.ledgerEntries || [];
  state.ledgerEntries.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    typeKey: "spese",
    typeLabel: "Spese",
    side: "uscite",
    amount: Number(totalCost.toFixed(2)),
    note: `Bilancio ${sub.block || "5 partite"} (${sub.date || ""})`,
    date: new Date().toLocaleDateString("it-IT")
  });

  sub.status = "accepted";
  sub.fromWagesFund = Number(fromWages.toFixed(2));
  sub.fromSocietyFund = Number(fromSociety.toFixed(2));

  saveState();
  renderAll();
};

window.rejectSubmission = function (submissionId) {
  if (!requireAdminAction("Solo l'Admin puo rifiutare i bilanci.")) return;
  const sub = (state.submissions || []).find((s) => Number(s.id) === Number(submissionId));
  if (!sub) return;
  sub.status = "rejected";
  saveState();
  renderSubmissions();
};


function requireAdminAction(msg) {
  if (state.role !== "admin") {
    alert(msg || "Azione riservata all'Admin.");
    return false;
  }
  return true;
}

function enforceStrictRolePermissions() {
  const isAdmin = state.role === "admin";

  // Nasconde form/controlli riservati all'Admin se l'utente non e' Admin
  const adminOnlyIds = [
    "officialForm",
    "createPlayerForm",
    "createCoachForm",
    "excelPlayersInput",
    "excelCoachesInput",
    "docxUploadInput",
    "adminTrainingRequestsPanel",
    "adminSubmissionsPanel",
    "adminTeamLedgerResetBox",
    "adminUserModerationBox"
  ];
  adminOnlyIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = isAdmin ? "" : "none";
  });

  // Nasconde eventuali contenitori di caricamento excel/docx per non-admin se hanno label/classe upload
  document.querySelectorAll('label[for="excelPlayersInput"], label[for="excelCoachesInput"], label[for="docxUploadInput"]').forEach((lbl) => {
    lbl.style.display = isAdmin ? "" : "none";
  });

  // Se non e' admin, limita la Zona Operativa alla propria squadra e nasconde pannelli admin
  if (!isAdmin) {
    if (!state.coachTeamId || !state.teams.some((t) => t.id === state.coachTeamId)) {
      state.coachTeamId = state.teams[0]?.id || "";
    }
    activeOpTeamId = state.coachTeamId;
  }
}

function applyBannerAndLogoVisuals() {
  const bImg = document.getElementById("heroBannerImg") || document.querySelector("#home .hero-banner img, [data-home-banner]");
  if (bImg) {
    if (state.theme?.bannerUrl) {
      bImg.src = state.theme.bannerUrl;
      bImg.style.display = "block";
    } else {
      bImg.removeAttribute("src");
      bImg.style.display = "none";
    }
  }
  const lImg = document.getElementById("leagueLogoImg") || document.querySelector("#home .league-logo img, [data-home-logo]");
  const lFb = document.getElementById("leagueLogoFallback");
  if (lImg) {
    if (state.theme?.logoUrl) {
      lImg.src = state.theme.logoUrl;
      lImg.style.display = "block";
      if (lFb) lFb.style.display = "none";
    } else {
      lImg.removeAttribute("src");
      lImg.style.display = "none";
      if (lFb) lFb.style.display = "";
    }
  }
}

function bindBannerAndLogoUploaders() {
  const bannerSelectors = "#homeBannerInput, #homeBannerFile, #adminBannerFile, [data-home-banner-input]";
  const logoSelectors = "#homeLogoInput, #homeLogoFile, #adminLogoFile, [data-home-logo-input]";

  document.querySelectorAll(bannerSelectors).forEach((inp) => {
    if (inp.dataset.fmlBoundBanner === "1") return;
    inp.dataset.fmlBoundBanner = "1";
    inp.addEventListener("change", async (e) => {
      if (!requireAdminAction("Solo l'Admin puo cambiare il banner.")) {
        e.target.value = "";
        return;
      }
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const dataUrl = await uploadImageToStorage(file, "league/banner");
      if (!dataUrl) return;
      state.theme = state.theme || {};
      state.theme.bannerUrl = dataUrl;
      saveState();
      applyBannerAndLogoVisuals();
      e.target.value = "";
    });
  });

  document.querySelectorAll(logoSelectors).forEach((inp) => {
    if (inp.dataset.fmlBoundLogo === "1") return;
    inp.dataset.fmlBoundLogo = "1";
    inp.addEventListener("change", async (e) => {
      if (!requireAdminAction("Solo l'Admin puo cambiare il logo.")) {
        e.target.value = "";
        return;
      }
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const dataUrl = await uploadImageToStorage(file, "league/logo");
      if (!dataUrl) return;
      state.theme = state.theme || {};
      state.theme.logoUrl = dataUrl;
      saveState();
      applyBannerAndLogoVisuals();
      e.target.value = "";
    });
  });
}


const FML_DEVICE_PARTICIPANT_KEY = "fml_device_participant_v1";
const FML_DEVICE_REQUEST_ID_KEY = "fml_device_request_id_v1";

function getLocalDeviceParticipant() {
  try {
    const raw = localStorage.getItem(FML_DEVICE_PARTICIPANT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setLocalDeviceParticipant(info) {
  try {
    if (info) localStorage.setItem(FML_DEVICE_PARTICIPANT_KEY, JSON.stringify(info));
    else localStorage.removeItem(FML_DEVICE_PARTICIPANT_KEY);
  } catch {}
}

function getLocalRequestId() {
  try {
    return localStorage.getItem(FML_DEVICE_REQUEST_ID_KEY) || "";
  } catch {
    return "";
  }
}

function setLocalRequestId(id) {
  try {
    if (id) localStorage.setItem(FML_DEVICE_REQUEST_ID_KEY, String(id));
    else localStorage.removeItem(FML_DEVICE_REQUEST_ID_KEY);
  } catch {}
}

function findMatchedParticipant(deviceInfo) {
  if (!deviceInfo || !Array.isArray(state.participants)) return null;
  if (deviceInfo.participantId) {
    const byId = state.participants.find((p) => String(p.id) === String(deviceInfo.participantId));
    if (byId) return byId;
  }
  if (deviceInfo.name) {
    const normName = String(deviceInfo.name).trim().toLowerCase();
    return state.participants.find((p) => String(p.name || "").trim().toLowerCase() === normName) || null;
  }
  return null;
}

function getAssignedTeamForParticipant(p, dev) {
  const assignments = state.teamAssignments || {};
  if (p?.id && assignments[p.id]) return assignments[p.id];
  if (dev?.requestId && assignments[dev.requestId]) return assignments[dev.requestId];
  if (p?.teamId) return p.teamId;
  if (dev?.teamId) return dev.teamId;
  return "";
}

function isDeviceApprovedForZonaOperativa() {
  if (state.role === "admin" || isAdminUnlocked()) return true;
  const dev = getLocalDeviceParticipant();
  if (!dev || dev.approved !== true) return false;
  const assignedTeam = getAssignedTeamForParticipant(findMatchedParticipant(dev), dev);
  return Boolean(assignedTeam && state.teams.some((t) => t.id === assignedTeam));
}

function getMatchingBanRecord(candidateName, candidateId, candidateReqId) {
  const bans = Array.isArray(state.bannedUsers) ? state.bannedUsers : [];
  const normName = String(candidateName || "").trim().toLowerCase();
  return (
    bans.find((b) => {
      if (!b) return false;
      if (candidateId && b.participantId && String(b.participantId) === String(candidateId)) return true;
      if (candidateReqId && b.requestId && String(b.requestId) === String(candidateReqId)) return true;
      if (normName && b.name && String(b.name).trim().toLowerCase() === normName) return true;
      return false;
    }) || null
  );
}

function syncActiveParticipantSession() {
  const dev = getLocalDeviceParticipant();
  const reqId = getLocalRequestId();
  const requests = Array.isArray(state.accessRequests) ? state.accessRequests : [];

  if (state.role !== "admin" && !isAdminUnlocked()) {
    const banRec = getMatchingBanRecord(dev?.name, dev?.participantId, reqId);
    if (banRec) {
      state.role = "allenatore";
      if (dev && dev.approved) {
        setLocalDeviceParticipant({ ...dev, approved: false });
      }
    }
  }

  // Controlla se una richiesta di accesso di questo dispositivo è stata approvata dall'Admin
  if (reqId) {
    const myReq = requests.find((r) => String(r.id) === String(reqId));
    if (myReq && myReq.status === "approved") {
      const assignedTeamId = myReq.assignedTeamId || myReq.requestedTeamId || state.teams[0]?.id || "";
      const fullLabel = `${myReq.firstName} ${myReq.lastName}`.trim();
      let pObj = (state.participants || []).find(
        (p) => String(p.id) === String(myReq.participantId || "") ||
          String(p.name || "").trim().toLowerCase() === fullLabel.toLowerCase()
      );
      if (!pObj) {
        pObj = {
          id: myReq.participantId || ("p-" + myReq.id),
          name: fullLabel,
          teamId: assignedTeamId,
          isAdmin: false
        };
        state.participants = state.participants || [];
        state.participants.push(pObj);
      } else {
        pObj.teamId = assignedTeamId;
      }
      state.teamAssignments = state.teamAssignments || {};
      state.teamAssignments[pObj.id] = assignedTeamId;

      setLocalDeviceParticipant({
        participantId: pObj.id,
        name: pObj.name,
        teamId: assignedTeamId,
        requestId: myReq.id,
        approved: true
      });
    }
  }

  const refreshedDev = getLocalDeviceParticipant();
  const matched = findMatchedParticipant(refreshedDev);

  if (matched) {
    if (matched.isAdmin === true) {
      setAdminUnlocked(true);
      state.role = "admin";
    } else if (state.role === "admin" && !isAdminUnlocked()) {
      state.role = "allenatore";
    }
    const targetTeamId = getAssignedTeamForParticipant(matched, refreshedDev);
    if (targetTeamId && state.teams.some((t) => t.id === targetTeamId)) {
      state.coachTeamId = targetTeamId;
      if (state.role !== "admin") {
        activeOpTeamId = targetTeamId;
      }
    }
  } else if (refreshedDev && refreshedDev.approved === true && refreshedDev.teamId && state.teams.some((t) => t.id === refreshedDev.teamId)) {
    state.coachTeamId = refreshedDev.teamId;
    if (state.role !== "admin") {
      activeOpTeamId = refreshedDev.teamId;
    }
  }

  // Nasconde la sezione Zona Operativa e la relativa voce di menu finché non c'è approvazione (o ruolo Admin)
  const canSeeZonaOp = isDeviceApprovedForZonaOperativa();
  const opNavs = document.querySelectorAll('.nav-item[data-section="zona-operativa"], [data-nav="zona-operativa"], a[href="#zona-operativa"], button[data-section="zona-operativa"]');
  opNavs.forEach((el) => {
    el.style.display = canSeeZonaOp ? "" : "none";
  });

  const opSec = document.getElementById("zona-operativa");
  if (opSec) {
    if (!canSeeZonaOp) {
      opSec.style.display = "none";
      if (opSec.classList.contains("active")) {
        opSec.classList.remove("active");
        const homeSec = document.getElementById("home") || document.querySelector(".page-section");
        if (homeSec) {
          homeSec.classList.add("active");
          homeSec.style.display = "";
        }
        document.querySelectorAll(".nav-item").forEach((n) => {
          n.classList.toggle("active", n.dataset.section === (homeSec?.id || "home"));
        });
      }
    } else if (opSec.classList.contains("active")) {
      opSec.style.display = "";
    }
  }
}

window.unlockFounderAdminFromGate = function () {
  const enteredPin = prompt("Inserisci il codice Admin:");
  if (enteredPin === null) return;
  if (enteredPin === ADMIN_ACCESS_PIN) {
    setAdminUnlocked(true);
    state.role = "admin";
    const adminTeamId = state.teams[0]?.id || "";
    setLocalDeviceParticipant({
      participantId: "admin-founder",
      name: "Admin",
      teamId: adminTeamId,
      approved: true
    });
    saveState();
    renderAll();
  } else {
    alert("Codice Admin non corretto.");
  }
};

window.submitFirstAccessRequest = function (e) {
  e.preventDefault();
  const firstName = (document.getElementById("firstAccessFirstName")?.value || "").trim();
  const lastName = (document.getElementById("firstAccessLastName")?.value || "").trim();
  const requestedTeamId = document.getElementById("firstAccessTeam")?.value || state.teams[0]?.id || "";
  if (!firstName || !lastName) return;

  const fullName = `${firstName} ${lastName}`.trim();
  const reqId = getLocalRequestId() || ("req-" + Date.now());
  setLocalRequestId(reqId);

  const banCheck = getMatchingBanRecord(fullName, "p-" + reqId, reqId);
  if (banCheck) {
    setLocalDeviceParticipant({
      participantId: "p-" + reqId,
      name: fullName,
      teamId: "",
      requestId: reqId,
      approved: false
    });
    renderAll();
    return;
  }

  const teamObj = state.teams.find((t) => t.id === requestedTeamId);

  const reqObj = {
    id: reqId,
    participantId: "p-" + reqId,
    firstName,
    lastName,
    requestedTeamId,
    requestedTeamName: teamObj?.name || requestedTeamId,
    assignedTeamId: "",
    status: "pending",
    createdAt: Date.now()
  };

  state.accessRequests = Array.isArray(state.accessRequests) ? state.accessRequests : [];
  const existingIdx = state.accessRequests.findIndex((r) => String(r.id) === String(reqId));
  if (existingIdx !== -1) state.accessRequests[existingIdx] = reqObj;
  else state.accessRequests.unshift(reqObj);

  setLocalDeviceParticipant({
    participantId: reqObj.participantId,
    name: fullName,
    teamId: "",
    requestId: reqId,
    approved: false
  });

  saveState();
  renderAll();
};

function renderFirstAccessGateModal() {
  const existingModal = document.getElementById("fmlFirstAccessModal");
  const devNow = getLocalDeviceParticipant();
  const reqIdNow = getLocalRequestId();
  const activeBan =
    state.role !== "admin" && !isAdminUnlocked()
      ? getMatchingBanRecord(devNow?.name, devNow?.participantId, reqIdNow)
      : null;

  if (activeBan) {
    let modal = existingModal;
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "fmlFirstAccessModal";
      modal.style.cssText =
        "position:fixed;inset:0;z-index:9999;background:rgba(6,12,9,0.94);display:flex;align-items:center;justify-content:center;padding:16px;";
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div class="panel-card" style="max-width:460px;width:100%;padding:22px;border-color:#e74c3c;">
        <span class="tag-pill" style="border-color:#e74c3c;color:#e74c3c;">Account Bannato</span>
        <h3 style="margin:10px 0 6px;">Accesso bloccato dall'Admin</h3>
        <p class="muted-note" style="margin:0 0 10px;">
          L'utente <strong>${activeBan.name || "Utente"}</strong> è stato bannato dalla lega.
        </p>
        <div class="sub-box" style="margin:0 0 14px;">
          <strong>Motivazione:</strong>
          <div style="margin-top:4px;">${activeBan.reason || "Nessuna motivazione specificata."}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-ghost" onclick="unlockFounderAdminFromGate()">Sono l'Admin</button>
        </div>
      </div>
    `;
    return;
  }

  if (isDeviceApprovedForZonaOperativa()) {
    if (existingModal) existingModal.remove();
    return;
  }

  const reqId = getLocalRequestId();
  const myReq = (state.accessRequests || []).find((r) => String(r.id) === String(reqId));

  let modal = existingModal;
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "fmlFirstAccessModal";
    modal.style.cssText =
      "position:fixed;inset:0;z-index:9999;background:rgba(6,12,9,0.92);display:flex;align-items:center;justify-content:center;padding:16px;";
    document.body.appendChild(modal);
  }

  if (myReq && myReq.status === "pending") {
    modal.innerHTML = `
      <div class="panel-card" style="max-width:460px;width:100%;padding:22px;">
        <span class="tag-pill">Richiesta inviata</span>
        <h3 style="margin:10px 0 6px;">In attesa di approvazione Admin</h3>
        <p class="muted-note" style="margin:0 0 14px;">
          Ciao <strong>${myReq.firstName} ${myReq.lastName}</strong>, la tua richiesta per la squadra
          <strong>${myReq.requestedTeamName || "da assegnare"}</strong> è stata inviata alla Zona Admin.
          La <strong>Zona Operativa</strong> resterà nascosta finché l'Admin non approverà e assegnerà la squadra.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-ghost" onclick="unlockFounderAdminFromGate()">Sono l'Admin (sblocca con PIN)</button>
        </div>
      </div>
    `;
    return;
  }

  if (myReq && myReq.status === "rejected") {
    modal.innerHTML = `
      <div class="panel-card" style="max-width:460px;width:100%;padding:22px;">
        <span class="tag-pill" style="border-color:#e74c3c;color:#e74c3c;">Richiesta non approvata</span>
        <h3 style="margin:10px 0 6px;">Accesso non ancora abilitato</h3>
        <p class="muted-note" style="margin:0 0 14px;">
          La precedente richiesta a nome <strong>${myReq.firstName} ${myReq.lastName}</strong> non è stata approvata. Puoi inviare una nuova richiesta qui sotto.
        </p>
        <form onsubmit="submitFirstAccessRequest(event)" class="stack-form">
          <input id="firstAccessFirstName" type="text" placeholder="Nome" value="${myReq.firstName}" required />
          <input id="firstAccessLastName" type="text" placeholder="Cognome" value="${myReq.lastName}" required />
          <select id="firstAccessTeam">
            ${(state.teams || []).map((t) => `<option value="${t.id}" ${t.id === myReq.requestedTeamId ? "selected" : ""}>${t.name}</option>`).join("")}
          </select>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <button type="submit" class="btn-primary">Invia nuova richiesta</button>
            <button type="button" class="btn-ghost" onclick="unlockFounderAdminFromGate()">Sono l'Admin</button>
          </div>
        </form>
      </div>
    `;
    return;
  }

  modal.innerHTML = `
    <div class="panel-card" style="max-width:460px;width:100%;padding:22px;">
      <span class="tag-pill">Primo accesso</span>
      <h3 style="margin:10px 0 6px;">Completa i tuoi dati per entrare</h3>
      <p class="muted-note" style="margin:0 0 14px;">
        Inserisci <strong>Nome</strong>, <strong>Cognome</strong> e <strong>Squadra di appartenenza</strong>.
        La richiesta andrà all'Admin per l'approvazione e l'assegnazione della Zona Operativa.
      </p>
      <form onsubmit="submitFirstAccessRequest(event)" class="stack-form">
        <input id="firstAccessFirstName" type="text" placeholder="Nome" required />
        <input id="firstAccessLastName" type="text" placeholder="Cognome" required />
        <select id="firstAccessTeam">
          ${(state.teams || []).map((t) => `<option value="${t.id}">${t.name}</option>`).join("")}
        </select>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button type="submit" class="btn-primary">Invia richiesta all'Admin</button>
          <button type="button" class="btn-ghost" onclick="unlockFounderAdminFromGate()">Sono l'Admin</button>
        </div>
      </form>
    </div>
  `;
}

window.approveAccessRequest = function (requestId) {
  if (state.role !== "admin") return;
  const req = (state.accessRequests || []).find((r) => String(r.id) === String(requestId));
  if (!req) return;
  const sel = document.getElementById(`assignTeamForReq_${req.id}`);
  const chosenTeamId = sel?.value || req.requestedTeamId || state.teams[0]?.id || "";
  const chosenTeam = state.teams.find((t) => t.id === chosenTeamId);

  req.status = "approved";
  req.assignedTeamId = chosenTeamId;
  req.assignedTeamName = chosenTeam?.name || chosenTeamId;

  const fullName = `${req.firstName} ${req.lastName}`.trim();
  let pObj = (state.participants || []).find(
    (p) => String(p.id) === String(req.participantId || "") ||
      String(p.name || "").trim().toLowerCase() === fullName.toLowerCase()
  );
  if (!pObj) {
    pObj = {
      id: req.participantId || ("p-" + req.id),
      name: fullName,
      teamId: chosenTeamId,
      isAdmin: false
    };
    state.participants = state.participants || [];
    state.participants.push(pObj);
  } else {
    pObj.teamId = chosenTeamId;
  }

  state.teamAssignments = state.teamAssignments || {};
  state.teamAssignments[pObj.id] = chosenTeamId;
  state.teamAssignments[req.id] = chosenTeamId;

  saveState();
  renderAll();
};

window.rejectAccessRequest = function (requestId) {
  if (state.role !== "admin") return;
  const req = (state.accessRequests || []).find((r) => String(r.id) === String(requestId));
  if (!req) return;
  req.status = "rejected";
  saveState();
  renderAll();
};

window.changeParticipantAssignedTeam = function (participantIdx, teamId) {
  if (state.role !== "admin") return;
  const p = state.participants?.[participantIdx];
  if (!p) return;
  p.teamId = teamId;
  state.teamAssignments = state.teamAssignments || {};
  state.teamAssignments[p.id] = teamId;
  saveState();
  renderAll();
};

function renderAdminAccessRequestsPanel() {
  const rolesEl = document.getElementById("participantsRolesList");
  if (!rolesEl) return;
  const hostCard = rolesEl.closest(".panel-card") || rolesEl.parentNode;
  if (!hostCard) return;

  let panel = document.getElementById("adminAccessRequestsPanel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "adminAccessRequestsPanel";
    panel.className = "sub-box";
    panel.style.marginBottom = "12px";
    hostCard.insertBefore(panel, hostCard.firstChild);
  }

  const pending = (state.accessRequests || []).filter((r) => r.status === "pending");
  panel.innerHTML = `
    <h4 style="margin:0 0 8px;">Richieste di Accesso e Assegnazione Squadra (${pending.length} in attesa)</h4>
    ${
      pending.length
        ? `<div class="stack-list">
            ${pending
              .map(
                (r) => `
                <div class="feed-item" style="padding:10px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong>${r.firstName} ${r.lastName}</strong>
                    <span class="tag-pill">Richiesta: ${r.requestedTeamName || "—"}</span>
                  </div>
                  <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px;">
                    <select id="assignTeamForReq_${r.id}" style="min-width:180px;">
                      ${(state.teams || [])
                        .map((t) => `<option value="${t.id}" ${t.id === r.requestedTeamId ? "selected" : ""}>${t.name}</option>`)
                        .join("")}
                    </select>
                    <button type="button" class="btn-primary" onclick="approveAccessRequest('${r.id}')">Approva e assegna</button>
                    <button type="button" class="btn-ghost" onclick="rejectAccessRequest('${r.id}')">Rifiuta</button>
                  </div>
                </div>`
              )
              .join("")}
          </div>`
        : `<p class="muted-note" style="margin:0;">Nessuna richiesta in attesa.</p>`
    }
  `;
}

function renderParticipantAccessBar() {
  const opSel = document.getElementById("opTeamSelect");
  if (!opSel) return;
  const hostParent = opSel.closest(".panel-card") || opSel.parentNode;
  if (!hostParent) return;

  let box = document.getElementById("participantAccessBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "participantAccessBox";
    box.className = "sub-box";
    box.style.marginBottom = "12px";
    hostParent.insertBefore(box, hostParent.firstChild);
  }

  const dev = getLocalDeviceParticipant();
  const matched = findMatchedParticipant(dev);
  const assignedTeamId = getAssignedTeamForParticipant(matched, dev) || activeOpTeamId;
  const activeTeamName = state.teams.find((t) => t.id === assignedTeamId)?.name || "Nessuna";

  box.innerHTML = `
    <div>
      <strong>Profilo e Zona Operativa</strong>
      <div class="muted-note" style="font-size:0.8rem;">
        Utente: <strong>${matched ? matched.name : dev?.name || "Admin"}</strong> •
        Squadra operativa assegnata: <strong>${activeTeamName}</strong> •
        Ruolo: <strong>${state.role === "admin" ? "Admin" : "Allenatore"}</strong>
      </div>
    </div>
  `;
}

// --- MODERAZIONE UTENTI: KICK / BAN + MOTIVAZIONE + BLACKLIST (ZONA ADMIN) ---
function ensureAdminUserModerationHost() {
  let host = document.getElementById("adminUserModerationBox");
  if (!host) {
    const teamEditorForm = document.getElementById("teamEditorForm");
    const teamEditorCard = teamEditorForm ? (teamEditorForm.closest(".panel-card") || teamEditorForm.parentNode) : null;
    host = document.createElement("div");
    host.id = "adminUserModerationBox";
    host.className = "panel-card";
    host.style.marginTop = "16px";
    if (teamEditorCard && teamEditorCard.parentNode) {
      teamEditorCard.insertAdjacentElement("afterend", host);
    } else {
      const adminSec = document.getElementById("admin");
      if (adminSec) adminSec.appendChild(host);
    }
  }
  return host;
}

function getModerationUserCandidates() {
  const map = new Map();
  (state.participants || []).forEach((p, idx) => {
    const key = `p:${p.id || idx}`;
    map.set(key, {
      key,
      label: `${p.name || "Partecipante"}${p.isAdmin ? " (Admin)" : ""}`,
      name: p.name || "Partecipante",
      participantId: p.id || "",
      requestId: "",
      sourceType: "participant",
      participantIdx: idx
    });
  });
  (state.accessRequests || []).forEach((r) => {
    const fullName = `${r.firstName || ""} ${r.lastName || ""}`.trim() || "Utente";
    const key = `req:${r.id}`;
    if (![...map.values()].some((x) => x.name.toLowerCase() === fullName.toLowerCase())) {
      map.set(key, {
        key,
        label: `${fullName} — Richiesta (${r.requestedTeamName || "Squadra"})`,
        name: fullName,
        participantId: r.participantId || "",
        requestId: r.id || "",
        sourceType: "request",
        requestIdRaw: r.id
      });
    }
  });
  return [...map.values()];
}

window.executeAdminUserModeration = function (e) {
  e.preventDefault();
  if (!requireAdminAction("Solo l'Admin può kickare o bannare utenti.")) return;

  const selKey = document.getElementById("modTargetUserSelect")?.value || "";
  const actionType = document.getElementById("modActionTypeSelect")?.value || "kick";
  const reason = (document.getElementById("modReasonInput")?.value || "").trim();
  const fbEl = document.getElementById("modActionFeedback");

  if (!selKey) {
    if (fbEl) fbEl.textContent = "Seleziona un utente da gestire.";
    return;
  }
  if (!reason) {
    if (fbEl) fbEl.textContent = "Inserisci una motivazione prima di procedere.";
    return;
  }

  const candidates = getModerationUserCandidates();
  const target = candidates.find((c) => c.key === selKey);
  if (!target) {
    if (fbEl) fbEl.textContent = "Utente non trovato.";
    return;
  }

  if (target.sourceType === "participant" && typeof target.participantIdx === "number") {
    const removed = state.participants[target.participantIdx];
    if (removed?.id && state.teamAssignments && state.teamAssignments[removed.id]) {
      delete state.teamAssignments[removed.id];
    }
    state.participants.splice(target.participantIdx, 1);
  }

  state.accessRequests = (state.accessRequests || []).filter((r) => {
    const fullName = `${r.firstName || ""} ${r.lastName || ""}`.trim().toLowerCase();
    const matchesReq = target.requestId && String(r.id) === String(target.requestId);
    const matchesName = fullName && fullName === String(target.name || "").trim().toLowerCase();
    return !(matchesReq || matchesName);
  });

  const entryRecord = {
    id: Date.now(),
    name: target.name,
    participantId: target.participantId || "",
    requestId: target.requestId || "",
    action: actionType,
    reason,
    date: new Date().toLocaleString("it-IT")
  };

  if (actionType === "ban") {
    state.bannedUsers = Array.isArray(state.bannedUsers) ? state.bannedUsers : [];
    state.bannedUsers.unshift(entryRecord);
  } else {
    state.kickedLogs = Array.isArray(state.kickedLogs) ? state.kickedLogs : [];
    state.kickedLogs.unshift(entryRecord);
  }

  const reasonInput = document.getElementById("modReasonInput");
  if (reasonInput) reasonInput.value = "";

  saveState();
  renderAll();

  const updatedFb = document.getElementById("modActionFeedback");
  if (updatedFb) {
    updatedFb.textContent =
      actionType === "ban"
        ? `Utente "${target.name}" bannato e aggiunto alla Blacklist.`
        : `Utente "${target.name}" kickato dalla lega.`;
  }
};

window.unbanUserFromBlacklist = function (banId) {
  if (!requireAdminAction("Solo l'Admin può sbannare utenti dalla Blacklist.")) return;
  const bans = Array.isArray(state.bannedUsers) ? state.bannedUsers : [];
  const target = bans.find((b) => String(b.id) === String(banId));
  if (!target) return;
  if (!confirm(`Vuoi sbannare "${target.name}" e rimuoverlo dalla Blacklist?`)) return;

  state.bannedUsers = bans.filter((b) => String(b.id) !== String(banId));
  saveState();
  renderAll();
};

let showAllKickLogs = false;

window.toggleKickHistoryLimit = function () {
  showAllKickLogs = !showAllKickLogs;
  renderAdminUserModerationSection();
};

function renderAdminUserModerationSection() {
  const host = ensureAdminUserModerationHost();
  if (!host) return;

  const isAdmin = state.role === "admin";
  host.style.display = isAdmin ? "" : "none";
  if (!isAdmin) return;

  const candidates = getModerationUserCandidates();
  const bans = Array.isArray(state.bannedUsers) ? state.bannedUsers : [];
  const kicks = Array.isArray(state.kickedLogs) ? state.kickedLogs : [];
  const visibleKicks = showAllKickLogs ? kicks : kicks.slice(0, 6);

  host.innerHTML = `
    <h3 style="margin:0 0 6px;">Gestione Utenti (Kick / Ban) e Blacklist</h3>
    <p class="muted-note" style="margin:0 0 12px;">
      Seleziona un utente, scegli se <strong>Kickarlo</strong> o <strong>Bannarlo</strong>, indica la motivazione e gestisci la Blacklist per sbannare.
    </p>

    <form id="adminUserModerationForm" onsubmit="executeAdminUserModeration(event)" class="stack-form">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;">
        <div>
          <label class="muted-note" style="display:block;margin-bottom:4px;">Utente</label>
          <select id="modTargetUserSelect">
            ${
              candidates.length
                ? candidates.map((c) => `<option value="${c.key}">${c.label}</option>`).join("")
                : `<option value="">Nessun utente disponibile</option>`
            }
          </select>
        </div>
        <div>
          <label class="muted-note" style="display:block;margin-bottom:4px;">Provvedimento</label>
          <select id="modActionTypeSelect">
            <option value="kick">Kicka utente</option>
            <option value="ban">Banna utente (Blacklist)</option>
          </select>
        </div>
      </div>

      <div>
        <label class="muted-note" style="display:block;margin-bottom:4px;">Motivazione</label>
        <textarea id="modReasonInput" rows="2" placeholder="Scrivi qui la motivazione del kick o del ban..." required></textarea>
      </div>

      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="submit" class="btn-primary">Applica provvedimento</button>
        <span id="modActionFeedback" class="muted-note" style="color:#2ecc71;font-weight:600;"></span>
      </div>
    </form>

    <div class="sub-box" style="margin-top:14px;">
      <h4 style="margin:0 0 8px;">Blacklist Utenti Bannati (${bans.length})</h4>
      <div id="adminBlacklistList" class="stack-list" style="max-height:240px;overflow-y:auto;padding-right:4px;">
        ${
          bans.length
            ? bans
                .map(
                  (b) => `
                  <div class="feed-item" style="padding:10px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                      <div>
                        <strong>${b.name}</strong>
                        <span class="tag-pill" style="margin-left:6px;border-color:#e74c3c;color:#e74c3c;">BANNATO</span>
                      </div>
                      <button type="button" class="btn-secondary" style="padding:4px 10px;font-size:0.8rem;" onclick="unbanUserFromBlacklist('${b.id}')">Sbanna</button>
                    </div>
                    <p class="muted-note" style="margin:6px 0 2px;"><strong>Motivazione:</strong> ${b.reason || "—"}</p>
                    <div class="muted-note" style="font-size:0.76rem;">Data: ${b.date || ""}</div>
                  </div>`
                )
                .join("")
            : `<p class="muted-note" style="margin:0;">Nessun utente presente in Blacklist.</p>`
        }
      </div>
    </div>

    <div class="sub-box" style="margin-top:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        <h4 style="margin:0;">Storico Kick (${kicks.length})</h4>
        ${
          kicks.length > 6
            ? `<button type="button" class="btn-ghost" style="padding:3px 8px;font-size:0.78rem;" onclick="toggleKickHistoryLimit()">${
                showAllKickLogs ? "Mostra ultimi 6" : `Mostra tutti (${kicks.length})`
              }</button>`
            : ""
        }
      </div>
      <div class="stack-list" style="max-height:240px;overflow-y:auto;padding-right:4px;">
        ${
          visibleKicks.length
            ? visibleKicks
                .map(
                  (k) => `
                  <div class="feed-item" style="padding:8px 10px;">
                    <strong>${k.name}</strong> <span class="tag-pill" style="margin-left:6px;">KICK</span>
                    <div class="muted-note" style="margin-top:4px;"><strong>Motivazione:</strong> ${k.reason || "—"}</div>
                    <div class="muted-note" style="font-size:0.75rem;margin-top:2px;">Data: ${k.date || ""}</div>
                  </div>`
                )
                .join("")
            : `<p class="muted-note" style="margin:0;">Nessun utente kickato di recente.</p>`
        }
      </div>
    </div>
  `;
}

// --- SEZIONE PRESTITI (RATE OGNI 3 SETTIMANE, INTERESSI 0%/5%/10%, REGISTRO ADMIN/PIN, SICUREZZA) ---
const THREE_WEEKS_MS = 21 * 24 * 60 * 60 * 1000;
let _loanRegistryUnlockedByPin = false;

function getLoanInterestRatePct(weeks) {
  const w = Number(weeks || 0);
  if (w >= 3 && w <= 10) return 0;
  if (w >= 11 && w <= 20) return 5;
  if (w >= 21 && w <= 24) return 10;
  return 0;
}

function computeLoanPlan(principal, installmentsCount) {
  const p = Math.max(0, Number(principal || 0));
  const n = Math.max(1, Math.min(8, Math.round(Number(installmentsCount || 1))));
  const weeks = n * 3;
  const interestPct = getLoanInterestRatePct(weeks);
  const totalRepayable = Number((p * (1 + interestPct / 100)).toFixed(2));
  const installmentAmount = Number((totalRepayable / n).toFixed(2));
  return {
    principal: Number(p.toFixed(2)),
    installmentsCount: n,
    weeks,
    interestPct,
    totalRepayable,
    installmentAmount
  };
}

function ensureLoansSectionElement() {
  let sec = document.getElementById("prestiti");
  if (!sec) {
    sec = document.createElement("section");
    sec.id = "prestiti";
    sec.className = "page-section";
    sec.style.display = "none";
    const anchorSec = document.getElementById("zona-operativa") || document.querySelector(".page-section");
    if (anchorSec && anchorSec.parentNode) {
      anchorSec.insertAdjacentElement("afterend", sec);
    } else {
      document.body.appendChild(sec);
    }
  }

  // Assicura voce di navigazione nella sidebar/navbar se non presente
  if (!document.querySelector('.nav-item[data-section="prestiti"]')) {
    const navRef = document.querySelector('.nav-item[data-section="zona-operativa"]') || document.querySelector(".nav-item");
    if (navRef && navRef.parentNode) {
      const link = document.createElement("a");
      link.href = "#prestiti";
      link.className = "nav-item";
      link.dataset.section = "prestiti";
      link.textContent = "Prestiti";
      navRef.insertAdjacentElement("afterend", link);
    }
  }
  return sec;
}

window.updateLoanCalculatorPreview = function () {
  const amtEl = document.getElementById("loanAmountInput");
  const instEl = document.getElementById("loanInstallmentsSelect");
  const prevEl = document.getElementById("loanCalcPreviewBox");
  if (!amtEl || !instEl || !prevEl) return;

  const amt = parseFloat(amtEl.value);
  const n = parseInt(instEl.value || "1", 10);
  const plan = computeLoanPlan(Number.isFinite(amt) && amt > 0 ? amt : 0, n);

  prevEl.innerHTML = `
    <div><strong>Durata stimata:</strong> ${plan.weeks} settimane (${plan.installmentsCount} rate da 3 settimane)</div>
    <div><strong>Interesse applicato:</strong> ${plan.interestPct}% (3–10 sett: 0% • 11–20 sett: 5% • 21–24 sett: 10%)</div>
    <div><strong>Totale da restituire:</strong> ${plan.totalRepayable.toFixed(2)}M</div>
    <div><strong>Importo ogni rata (ogni 3 settimane):</strong> <strong style="color:#2ecc71;">${plan.installmentAmount.toFixed(2)}M</strong></div>
  `;
};

window.submitLoanRequest = function (e) {
  e.preventDefault();
  const teamId = document.getElementById("loanTeamSelect")?.value || activeOpTeamId || state.teams[0]?.id || "";
  const amount = parseFloat(document.getElementById("loanAmountInput")?.value || "0");
  const n = parseInt(document.getElementById("loanInstallmentsSelect")?.value || "1", 10);
  const note = (document.getElementById("loanNoteInput")?.value || "").trim();
  const fb = document.getElementById("loanRequestFeedback");

  const team = state.teams.find((t) => t.id === teamId);
  if (!team || !Number.isFinite(amount) || amount <= 0) return;

  const plan = computeLoanPlan(amount, n);
  state.loans = Array.isArray(state.loans) ? state.loans : [];
  state.loans.unshift({
    id: Date.now(),
    teamId: team.id,
    teamName: team.name,
    principal: plan.principal,
    installmentsCount: plan.installmentsCount,
    installmentsPaid: 0,
    weeks: plan.weeks,
    interestPct: plan.interestPct,
    totalRepayable: plan.totalRepayable,
    paidAmount: 0,
    remainingAmount: plan.totalRepayable,
    installmentAmount: plan.installmentAmount,
    autoDebitActive: false,
    nextDueAt: null,
    note,
    status: "pending",
    createdAt: Date.now()
  });

  saveState();
  renderLoansSection();
  const updatedFb = document.getElementById("loanRequestFeedback");
  if (updatedFb) {
    updatedFb.textContent = `Richiesta prestito (${plan.principal}M in ${plan.installmentsCount} rate / ${plan.weeks} sett.) inviata all'Admin per conferma.`;
  }
};

window.approveLoanRequest = function (loanId) {
  if (!requireAdminAction("Solo l'Admin può confermare i prestiti.")) return;
  const loan = (state.loans || []).find((l) => String(l.id) === String(loanId));
  if (!loan || loan.status !== "pending") return;

  const team = state.teams.find((t) => t.id === loan.teamId);
  if (!team) return;

  // Accredito immediato e registrazione automatica a bilancio (linea verde Entrate)
  applyLedgerEntryToTeam(
    team,
    "entrate",
    loan.principal,
    "incassi",
    "Incassi",
    `Prestito approvato (${loan.principal}M — ${loan.installmentsCount} rate / ${loan.weeks} sett.)`
  );

  loan.status = "active";
  loan.autoDebitActive = true;
  loan.approvedAt = Date.now();
  loan.nextDueAt = Date.now() + THREE_WEEKS_MS;

  saveState();
  renderAll();
};

window.rejectLoanRequest = function (loanId) {
  if (!requireAdminAction("Solo l'Admin può rifiutare i prestiti.")) return;
  const loan = (state.loans || []).find((l) => String(l.id) === String(loanId));
  if (!loan || loan.status !== "pending") return;
  loan.status = "rejected";
  saveState();
  renderLoansSection();
};

// Addebito automatico ogni 3 settimane (o riscossione rata manuale/scaduta)
function chargeSingleLoanInstallment(loan, isAutomatic = true) {
  if (!loan || loan.status !== "active" || loan.autoDebitActive === false) {
    return { status: "skipped" };
  }
  const team = state.teams.find((t) => t.id === loan.teamId);
  if (!team) return { status: "skipped" };

  const rem = Number(loan.remainingAmount || 0);
  if (rem <= 0) {
    loan.status = "completed";
    loan.autoDebitActive = false;
    loan.remainingAmount = 0;
    return { status: "completed" };
  }

  const dueAmount = Number(Math.min(Number(loan.installmentAmount || rem), rem).toFixed(2));
  team.funds = team.funds || { acquisti: 0, ingaggi: 0, societa: 0 };

  // Verifica fondi disponibili (privilegia Fondo Acquisti, poi Fondo Società se necessario)
  const availAcquisti = Number(team.funds.acquisti || 0);
  if (availAcquisti < dueAmount) {
    state.loanSanctionAlerts = Array.isArray(state.loanSanctionAlerts) ? state.loanSanctionAlerts : [];
    const existingAlert = state.loanSanctionAlerts.find(
      (a) => String(a.loanId) === String(loan.id) && a.status === "pending"
    );
    if (!existingAlert) {
      state.loanSanctionAlerts.unshift({
        id: Date.now() + Math.floor(Math.random() * 1000),
        loanId: loan.id,
        teamId: team.id,
        teamName: team.name,
        dueAmount,
        availableFunds: availAcquisti,
        installmentNumber: Number(loan.installmentsPaid || 0) + 1,
        status: "pending",
        createdAt: new Date().toLocaleString("it-IT")
      });
    }
    return { status: "insufficient_funds" };
  }

  // Scala rata e registra automaticamente a bilancio (linea rossa Uscite)
  applyLedgerEntryToTeam(
    team,
    "uscite",
    dueAmount,
    "spese",
    "Spese",
    `Rata prestito #${Number(loan.installmentsPaid || 0) + 1}/${loan.installmentsCount} (${team.name})`
  );

  loan.paidAmount = Number((Number(loan.paidAmount || 0) + dueAmount).toFixed(2));
  loan.remainingAmount = Number(Math.max(0, rem - dueAmount).toFixed(2));
  loan.installmentsPaid = Number(loan.installmentsPaid || 0) + 1;

  if (loan.remainingAmount <= 0.009 || loan.installmentsPaid >= loan.installmentsCount) {
    loan.remainingAmount = 0;
    loan.status = "completed";
    loan.autoDebitActive = false;
    loan.nextDueAt = null;
  } else {
    loan.nextDueAt = Date.now() + THREE_WEEKS_MS;
  }

  return { status: "charged", amount: dueAmount };
}

function processDueThreeWeekLoans() {
  const now = Date.now();
  let changed = false;
  (state.loans || []).forEach((loan) => {
    if (loan.status === "active" && loan.autoDebitActive !== false && loan.nextDueAt && now >= Number(loan.nextDueAt)) {
      const res = chargeSingleLoanInstallment(loan, true);
      if (res.status === "charged" || res.status === "completed" || res.status === "insufficient_funds") {
        changed = true;
      }
    }
  });
  return changed;
}

window.triggerDueLoanInstallmentsNow = function () {
  if (!requireAdminAction("Solo l'Admin può processare le scadenze rate.")) return;
  let processed = 0;
  (state.loans || []).forEach((loan) => {
    if (loan.status === "active" && loan.autoDebitActive !== false && Number(loan.remainingAmount || 0) > 0) {
      const res = chargeSingleLoanInstallment(loan, false);
      if (res.status === "charged" || res.status === "completed" || res.status === "insufficient_funds") {
        processed++;
      }
    }
  });
  saveState();
  renderAll();
  if (processed === 0) {
    alert("Nessuna rata attiva da elaborare.");
  }
};

window.applyLoanDefaultSanction = function (alertId) {
  if (!requireAdminAction("Solo l'Admin può applicare la sanzione per rata non pagata.")) return;
  const alertItem = (state.loanSanctionAlerts || []).find((a) => String(a.id) === String(alertId));
  if (!alertItem) return;

  const selEl = document.getElementById(`loanSanctionPreset_${alertItem.id}`);
  const customEl = document.getElementById(`loanSanctionCustom_${alertItem.id}`);
  const chosenPreset = selEl?.value || "Targhetta: Mancato pagamento rata prestito (-5M)";
  const customTxt = (customEl?.value || "").trim();
  const sanctionText = customTxt || chosenPreset;

  const team = state.teams.find((t) => t.id === alertItem.teamId);
  if (team) {
    team.sanctions = team.sanctions || [];
    team.sanctions.push(sanctionText);

    // Se è selezionata una penalità economica (es. -5M o -10M), applica anche sull'uscita/fondo acquisti
    const matchPen = sanctionText.match(/-(\d+(?:[.,]\d+)?)\s*M/i);
    if (matchPen) {
      const penVal = parseFloat(matchPen[1].replace(",", "."));
      if (Number.isFinite(penVal) && penVal > 0) {
        applyLedgerEntryToTeam(
          team,
          "uscite",
          penVal,
          "spese",
          "Spese",
          `Sanzione mancata rata prestito: ${sanctionText}`
        );
      }
    }
  }

  alertItem.status = "resolved";
  alertItem.appliedSanction = sanctionText;
  saveState();
  renderAll();
};

// Bottone per singola squadra con debito: termina l'addebito ogni 3 settimane (sistema di sicurezza anti-bug)
window.stopTeamLoanAutoDebit = function (teamId) {
  if (!requireAdminAction("Solo l'Admin può terminare l'addebito automatico di una squadra.")) return;
  const team = state.teams.find((t) => t.id === teamId);
  if (!team) return;
  if (!confirm(`Terminare l'addebitazione ogni 3 settimane per ${team.name}? Il debito residuo resterà visibile a registro ma non scatteranno più addebiti automatici.`)) {
    return;
  }
  (state.loans || []).forEach((l) => {
    if (l.teamId === teamId && l.status === "active") {
      l.autoDebitActive = false;
      l.nextDueAt = null;
      l.status = "stopped";
    }
  });
  saveState();
  renderAll();
};

window.unlockLoanRegistryWithPin = function () {
  const pin = prompt("Inserisci la password / PIN Admin per aprire il Registro Prestiti:");
  if (pin === null) return;
  if (pin === ADMIN_ACCESS_PIN) {
    _loanRegistryUnlockedByPin = true;
    setAdminUnlocked(true);
    renderLoansSection();
  } else {
    alert("Password / PIN non corretto.");
  }
};

function renderLoansSection() {
  const sec = ensureLoansSectionElement();
  if (!sec) return;

  const isAdmin = state.role === "admin";
  const canViewRegistry = isAdmin || _loanRegistryUnlockedByPin;
  const availableTeams = isAdmin
    ? state.teams
    : state.teams.filter((t) => t.id === (activeOpTeamId || state.coachTeamId || state.teams[0]?.id));
  const defaultTeamId = activeOpTeamId || state.coachTeamId || availableTeams[0]?.id || state.teams[0]?.id || "";

  const pendingLoans = (state.loans || []).filter((l) => l.status === "pending");
  const pendingAlerts = (state.loanSanctionAlerts || []).filter((a) => a.status === "pending");

  // Aggrega stato debito per singola squadra (per il registro e il bottone anti-bug)
  const teamDebtSummaries = state.teams
    .map((t) => {
      const teamLoans = (state.loans || []).filter((l) => l.teamId === t.id && l.status !== "rejected");
      const totalCollected = Number(teamLoans.reduce((s, l) => s + Number(l.paidAmount || 0), 0).toFixed(2));
      const totalRemaining = Number(
        teamLoans
          .filter((l) => l.status === "active" || l.status === "stopped")
          .reduce((s, l) => s + Number(l.remainingAmount || 0), 0)
          .toFixed(2)
      );
      const hasActiveAutoDebit = teamLoans.some((l) => l.status === "active" && l.autoDebitActive !== false);
      return {
        team: t,
        loans: teamLoans,
        totalCollected,
        totalRemaining,
        hasActiveAutoDebit
      };
    })
    .filter((item) => item.loans.length > 0);

  sec.innerHTML = `
    <div class="section-header-flex">
      <div>
        <h2>Prestiti</h2>
        <p class="muted-note">Richiedi liquidità immediata, scegli il numero di rate (ogni 3 settimane) e verifica fasce d'interesse: <strong>3–10 sett. 0%</strong> • <strong>11–20 sett. 5%</strong> • <strong>21–24 sett. 10%</strong>.</p>
      </div>
      <span class="tag-pill">Ciclo rata: ogni 3 settimane</span>
    </div>

    <div class="two-col-grid">
      <div class="panel-card">
        <h3>Richiedi un Prestito</h3>
        <form id="loanRequestForm" onsubmit="submitLoanRequest(event)" class="stack-form">
          <div>
            <label class="muted-note" style="display:block;margin-bottom:4px;">Squadra</label>
            <select id="loanTeamSelect">
              ${(availableTeams.length ? availableTeams : state.teams)
                .map((t) => `<option value="${t.id}" ${t.id === defaultTeamId ? "selected" : ""}>${t.name}</option>`)
                .join("")}
            </select>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;">
            <div>
              <label class="muted-note" style="display:block;margin-bottom:4px;">Importo prestito (M)</label>
              <input type="number" id="loanAmountInput" step="0.5" min="1" placeholder="Es. 20" oninput="updateLoanCalculatorPreview()" required />
            </div>
            <div>
              <label class="muted-note" style="display:block;margin-bottom:4px;">Numero di rate (ogni 3 sett.)</label>
              <select id="loanInstallmentsSelect" onchange="updateLoanCalculatorPreview()">
                ${[1, 2, 3, 4, 5, 6, 7, 8]
                  .map((n) => `<option value="${n}">${n} ${n === 1 ? "rata" : "rate"} (${n * 3} settimane)</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          <div>
            <label class="muted-note" style="display:block;margin-bottom:4px;">Nota / Motivo (opzionale)</label>
            <input type="text" id="loanNoteInput" placeholder="Es. Mercato o copertura ingaggi" />
          </div>

          <div id="loanCalcPreviewBox" class="sub-box" style="margin-top:4px;"></div>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button type="submit" class="btn-primary">Invia richiesta prestito</button>
            <span id="loanRequestFeedback" class="muted-note" style="color:#2ecc71;font-weight:600;"></span>
          </div>
        </form>
      </div>

      <div class="panel-card">
        <h3>Avvisi e Conferme Admin</h3>
        ${
          !isAdmin
            ? `<p class="muted-note">Le conferme prestiti e le sanzioni per fondi insufficienti vengono gestite nella Zona Admin.</p>`
            : `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <span class="tag-pill">Prestiti in attesa: ${pendingLoans.length}</span>
              <button type="button" class="btn-ghost" style="padding:4px 10px;font-size:0.8rem;" onclick="triggerDueLoanInstallmentsNow()">Elabora rate ora</button>
            </div>

            <div class="stack-list">
              ${
                pendingLoans.length
                  ? pendingLoans
                      .map(
                        (l) => `
                        <div class="feed-item">
                          <strong>${l.teamName}</strong> — <span class="tag-pill">${l.principal}M</span>
                          <div class="muted-note" style="margin-top:4px;">
                            ${l.installmentsCount} rate (${l.weeks} settimane) • Interesse ${l.interestPct}% • Totale: <strong>${l.totalRepayable}M</strong> • Rata: <strong>${l.installmentAmount}M</strong>
                            ${l.note ? `<br/>Nota: ${l.note}` : ""}
                          </div>
                          <div class="action-row" style="margin-top:8px;">
                            <button type="button" class="btn-primary" onclick="approveLoanRequest(${l.id})">Conferma e accredita</button>
                            <button type="button" class="btn-ghost" onclick="rejectLoanRequest(${l.id})">Rifiuta</button>
                          </div>
                        </div>`
                      )
                      .join("")
                  : `<p class="muted-note">Nessuna richiesta di prestito in attesa.</p>`
              }
            </div>

            <h4 style="margin:14px 0 8px;">Avvisi Mancanza Fondi Rata (${pendingAlerts.length})</h4>
            <div class="stack-list">
              ${
                pendingAlerts.length
                  ? pendingAlerts
                      .map(
                        (a) => `
                        <div class="feed-item" style="border-color:#e74c3c;">
                          <strong>${a.teamName}</strong> — Rata #${a.installmentNumber} da <strong>${a.dueAmount}M</strong> non riscossa (Disponibili: ${Number(a.availableFunds || 0).toFixed(2)}M)
                          <div class="stack-form" style="margin-top:8px;">
                            <select id="loanSanctionPreset_${a.id}">
                              <option value="Sanzione Prestito: Mancato pagamento rata (-5M)">Sanzione -5M (Targhetta + Bilancio)</option>
                              <option value="Sanzione Prestito: Mancato pagamento rata (-10M)">Sanzione -10M (Targhetta + Bilancio)</option>
                              <option value="Targhetta: Rata prestito in ritardo">Solo targhetta ritardo rata</option>
                              <option value="Blocco mercato temporaneo per rata prestito">Blocco mercato temporaneo</option>
                            </select>
                            <input type="text" id="loanSanctionCustom_${a.id}" placeholder="Oppure scrivi una sanzione personalizzata..." />
                            <button type="button" class="btn-secondary" onclick="applyLoanDefaultSanction(${a.id})">Applica sanzione</button>
                          </div>
                        </div>`
                      )
                      .join("")
                  : `<p class="muted-note">Nessun avviso di fondi insufficienti.</p>`
              }
            </div>
          `
        }
      </div>
    </div>

    <div class="panel-card" style="margin-top:16px;">
      <div class="section-header-flex">
        <div>
          <h3 style="margin:0;">Registro Prestiti</h3>
          <p class="muted-note" style="margin:4px 0 0;">Riepilogo rate riscosse per squadra, residuo da estinguere e controllo di sicurezza anti-bug.</p>
        </div>
        ${
          !canViewRegistry
            ? `<button type="button" class="btn-secondary" onclick="unlockLoanRegistryWithPin()">Sblocca Registro (Password Admin)</button>`
            : `<span class="tag-pill" style="border-color:#2ecc71;color:#2ecc71;">Accesso Registro Attivo</span>`
        }
      </div>

      ${
        !canViewRegistry
          ? `<p class="muted-note" style="margin-top:10px;">Il Registro Prestiti è riservato all'Admin oppure accessibile inserendo la password Admin.</p>`
          : `
          <div class="stack-list" style="margin-top:12px;">
            ${
              teamDebtSummaries.length
                ? teamDebtSummaries
                    .map((item) => {
                      const { team, totalCollected, totalRemaining, hasActiveAutoDebit } = item;
                      return `
                        <div class="feed-item" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                          <div>
                            <strong>${team.name}</strong>
                            <div class="muted-note" style="margin-top:4px;">
                              Rate riscosse: <strong style="color:#2ecc71;">${totalCollected.toFixed(2)}M</strong> •
                              Residuo da estinguere: <strong style="color:${totalRemaining > 0 ? "#e74c3c" : "#2ecc71"};">${totalRemaining.toFixed(2)}M</strong> •
                              Addebito ogni 3 sett.: <strong>${hasActiveAutoDebit ? "Attivo" : "Fermato / Estinto"}</strong>
                            </div>
                          </div>
                          ${
                            isAdmin && totalRemaining > 0
                              ? `<button type="button" class="btn-ghost" onclick="stopTeamLoanAutoDebit('${team.id}')">Termina addebitazione</button>`
                              : ""
                          }
                        </div>`;
                    })
                    .join("")
                : `<p class="muted-note">Nessun prestito registrato finora.</p>`
            }
          </div>
        `
      }
    </div>
  `;

  updateLoanCalculatorPreview();
}

function renderAll() {
  syncAllPlayersCache();
  syncActiveParticipantSession();
  processDueThreeWeekLoans();
  enforceStrictRolePermissions();
  applyRoleAndTheme();
  applyBannerAndLogoVisuals();
  bindBannerAndLogoUploaders();
  renderOfficials();
  renderNewsFeed();
  syncSelects();
  renderTeamsSection();
  renderZonaOperativa();
  renderListoni();
  renderRules();
  renderAlbo();
  renderParticipantsRoles();
  syncTeamEditorSelector();
  renderDirectFileLink();
  renderSanctionsOverview();
  renderAdminTrainingRequests();
  renderSubmissions();
  renderAdminUserModerationSection();
  renderLoansSection();
  renderFirstAccessGateModal();
}

renderAll();
initFirebaseRealtimeSync();

// --- SEZIONE BILANCI SQUADRA (VENDITE, ACQUISTI, INCASSI, SPESE) ---
const LEDGER_ITEM_TYPES = {
  vendite: { label: "Vendite", side: "entrate", signLabel: "+Entrate" },
  incassi: { label: "Incassi", side: "entrate", signLabel: "+Entrate" },
  acquisti: { label: "Acquisti", side: "uscite", signLabel: "+Uscite" },
  spese: { label: "Spese", side: "uscite", signLabel: "+Uscite" }
};

function ensureTeamLedgerHost(ledgerEl) {
  let host = document.getElementById("teamLedgerSubmissionBox");
  if (!host && ledgerEl) {
    const parentCard = ledgerEl.closest(".panel-card") || ledgerEl.parentNode;
    host = document.createElement("div");
    host.id = "teamLedgerSubmissionBox";
    host.className = "sub-box";
    host.style.marginTop = "14px";
    if (parentCard) parentCard.appendChild(host);
  }
  return host;
}

function renderTeamLedgerSection(team) {
  const ledgerEl = document.getElementById("opLedgerLines");
  const host = ensureTeamLedgerHost(ledgerEl);
  if (!host || !team) return;

  const entries = (state.ledgerEntries || []).filter((e) => e.teamId === team.id).slice(0, 8);
  const prevType = document.getElementById("teamLedgerType")?.value || "vendite";
  const prevNote = document.getElementById("teamLedgerNote")?.value || "";

  host.innerHTML = `
    <h4 style="margin:0 0 8px;">Sezione Bilanci — Invia Voci Squadra</h4>
    <p class="muted-note" style="margin:0 0 10px;">Registra <strong>Vendite</strong> e <strong>Incassi</strong> (linee verdi Entrate) oppure <strong>Acquisti</strong> e <strong>Spese</strong> (linee rosse Uscite) per <strong>${team.name}</strong> — aggiorna automaticamente anche i fondi trasferimenti.</p>
    <form id="teamLedgerSubmitForm" class="stack-form">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
        <select id="teamLedgerType">
          <option value="vendite" ${prevType === "vendite" ? "selected" : ""}>Vendite (+Entrate)</option>
          <option value="incassi" ${prevType === "incassi" ? "selected" : ""}>Incassi (+Entrate)</option>
          <option value="acquisti" ${prevType === "acquisti" ? "selected" : ""}>Acquisti (+Uscite)</option>
          <option value="spese" ${prevType === "spese" ? "selected" : ""}>Spese (+Uscite)</option>
        </select>
        <input type="number" id="teamLedgerAmount" step="0.05" min="0.05" placeholder="Importo (M)" required />
        <input type="text" id="teamLedgerNote" placeholder="Causale / dettaglio (es. cessione o stadio)" value="${prevNote.replace(/"/g, "&quot;")}" />
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="submit" class="btn-primary">Invia voce a bilancio</button>
        <span id="teamLedgerFeedback" class="muted-note" style="color:#2ecc71;font-weight:600;"></span>
      </div>
    </form>
    <div id="teamLedgerRecentList" class="stack-list" style="margin-top:10px;">
      ${
        entries.length
          ? entries
              .map((item) => {
                const isIn = item.side === "entrate";
                return `<div class="feed-item" style="padding:8px 10px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <span><span class="tag-pill">${item.typeLabel}</span> <strong>${item.note || item.typeLabel}</strong></span>
                    <strong style="color:${isIn ? "#2ecc71" : "#e74c3c"};">${isIn ? "+" : "-"}${item.amount}M</strong>
                  </div>
                  <div class="muted-note" style="font-size:0.78rem;margin-top:2px;">${item.date || ""}</div>
                </div>`;
              })
              .join("")
          : `<p class="muted-note" style="margin:0;">Nessuna voce inviata per ${team.name}.</p>`
      }
    </div>
  `;

  document.getElementById("teamLedgerSubmitForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const typeKey = document.getElementById("teamLedgerType").value;
    const amount = parseFloat(document.getElementById("teamLedgerAmount").value);
    const note = document.getElementById("teamLedgerNote").value.trim();
    const meta = LEDGER_ITEM_TYPES[typeKey] || LEDGER_ITEM_TYPES.vendite;
    if (!amount || amount <= 0) return;

    applyLedgerEntryToTeam(team, meta.side, amount, typeKey, meta.label, note);

    saveState();
    renderZonaOperativa();
    const fb = document.getElementById("teamLedgerFeedback");
    if (fb) fb.textContent = `${meta.label} (${amount}M) registrato su ${meta.side} e fondi trasferimenti.`;
  });
}

// --- RESET BILANCI PER SINGOLA SQUADRA (ADMIN) ---
function ensureAdminLedgerResetHost(anchorEl) {
  let host = document.getElementById("adminTeamLedgerResetBox");
  if (!host && anchorEl) {
    const parentCard = anchorEl.closest(".panel-card") || anchorEl.parentNode;
    host = document.createElement("div");
    host.id = "adminTeamLedgerResetBox";
    host.className = "sub-box";
    host.style.marginTop = "14px";
    if (parentCard) parentCard.appendChild(host);
  }
  return host;
}

function renderAdminLedgerResetSection(anchorEl) {
  const host = ensureAdminLedgerResetHost(anchorEl);
  if (!host) return;
  const isAdmin = state.role === "admin";

  host.innerHTML = `
    <h4 style="margin:0 0 6px;">Reset Bilanci (Entrate / Uscite) per Squadra</h4>
    <p class="muted-note" style="margin:0 0 10px;">Azzera le linee verdi (Entrate) e rosse (Uscite) di una singola squadra senza toccare i fondi.</p>
    <div class="stack-list">
      ${state.teams
        .map((t) => {
          const inV = Number(t.ledger?.entrate || 0);
          const outV = Number(t.ledger?.uscite || 0);
          const teamEntries = (state.ledgerEntries || []).filter((e) => e.teamId === t.id).slice(0, 6);
          const entriesHtml = teamEntries.length
            ? `<div class="stack-list" style="margin-top:8px;">
                ${teamEntries
                  .map((item) => {
                    const isIn = item.side === "entrate";
                    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.82rem;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,0.03);">
                      <span><strong style="color:${isIn ? "#2ecc71" : "#e74c3c"};">${isIn ? "Entrata" : "Uscita"}</strong> (${item.typeLabel || ""}) — ${item.note || "Voce bilancio"}</span>
                      <strong style="color:${isIn ? "#2ecc71" : "#e74c3c"};">${isIn ? "+" : "-"}${item.amount}M</strong>
                    </div>`;
                  })
                  .join("")}
              </div>`
            : `<div class="muted-note" style="font-size:0.78rem;margin-top:4px;">Nessun movimento recente registrato.</div>`;

          return `<div class="feed-item" style="padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <div>
                <strong>${t.name}</strong>
                <div class="muted-note" style="font-size:0.8rem;">
                  <span style="color:#2ecc71;font-weight:600;">Entrate: ${inV}M</span> •
                  <span style="color:#e74c3c;font-weight:600;">Uscite: ${outV}M</span>
                </div>
              </div>
              <button type="button" class="btn-ghost" ${!isAdmin ? "disabled" : ""} onclick="resetTeamLedger('${t.id}')">Resetta bilancio</button>
            </div>
            ${entriesHtml}
          </div>`;
        })
        .join("")}
    </div>
  `;
}

window.resetTeamLedger = function (teamId) {
  if (state.role !== "admin") return;
  const team = state.teams.find((t) => t.id === teamId);
  if (!team) return;
  if (!confirm(`Vuoi resettare Entrate e Uscite del bilancio per ${team.name}?`)) return;
  team.ledger = { entrate: 0, uscite: 0 };
  state.ledgerEntries = (state.ledgerEntries || []).filter((e) => e.teamId !== teamId);
  saveState();
  renderAll();
};
