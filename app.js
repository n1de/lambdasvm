(() => {
  "use strict";

  const CFG = window.BIGHULCB_CONFIG || {};
  const HAS_SUPABASE =
    Boolean(CFG.SUPABASE_URL) &&
    Boolean(CFG.SUPABASE_ANON_KEY) &&
    !String(CFG.SUPABASE_URL).includes("your-project-ref") &&
    typeof window.supabase !== "undefined";

  const supabaseClient = HAS_SUPABASE
    ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY)
    : null;

  const WEEK_KEYS = [
    ["mon", "Пн"],
    ["tue", "Вт"],
    ["wed", "Ср"],
    ["thu", "Чт"],
    ["fri", "Пт"],
    ["sat", "Сб"],
    ["sun", "Нд"],
  ];

  const CHAIN_META = {
    HUMANA: { label: "HUMANA", color: "#3B82F6" },
    WEIGHT: { label: "На вагу", color: "#2ED573" },
    PIECE: { label: "Поштучно", color: "#FFB020" },
    MIXED: { label: "Мікс", color: "#E6FF3F" },
  };

  const DEFAULT_SCHEDULE = {
    mon: "09:00-20:00",
    tue: "09:00-20:00",
    wed: "09:00-20:00",
    thu: "09:00-20:00",
    fri: "09:00-20:00",
    sat: "10:00-19:00",
    sun: "10:00-18:00",
  };

  // --- App State ---
  const storedId = localStorage.getItem("lsvm_device_id") || ("web_" + Math.random().toString(36).slice(2, 12));
  localStorage.setItem("lsvm_device_id", storedId);

  const state = {
    playerId: storedId,
    playerName: localStorage.getItem("lsvm_nickname") || "",
    canSecondHand: localStorage.getItem("lsvm_can_sh") === "1",
    canNotes: localStorage.getItem("lsvm_can_notes") === "1",
    groups: JSON.parse(localStorage.getItem("lsvm_groups") || '["Усім"]'),
    isSatellite: false,
    sharedNotes: [],
    transport: null, // "supabase" | "lan"
    realtimeChannel: null,
    lanSocket: null,
    roomCode: "",
    currentRoundIndex: 0,
    totalRounds: 10,
    roundStartMs: 0,
    roundTimerId: null,
    remainingSec: 30,
    hasSubmitted: false,
    quizMode: "MULTIPLE_CHOICE",

    // Second-Hand state
    stores: [],
    humanaCycle: {
      current_cycle_start: todayKyivIso(),
      cycle_length_days: 35,
      final_sale_price_uah: 26,
    },
    onlyHumana: false,
    onlyOpen: false,
    restockWithinDays: null,
    viewMode: "map", // "map" | "list"
    selectedStoreId: null,
    editorStoreId: null,
    editorLat: 49.8397,
    editorLng: 24.0297,
    map: null,
    mapReady: false,
  };

  // --- DOM Helpers ---
  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("toastBanner");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add("hidden"), 3500);
  }

  function todayKyivIso() {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kyiv",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(new Date());
  }

  function nowKyivParts() {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Kyiv",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });
    const dayMap = {
      Mon: "mon",
      Tue: "tue",
      Wed: "wed",
      Thu: "thu",
      Fri: "fri",
      Sat: "sat",
      Sun: "sun",
    };
    return {
      dayKey: dayMap[map.weekday] || "mon",
      minutesNow: Number(map.hour) * 60 + Number(map.minute),
    };
  }

  function parseTimeToMin(str) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(str.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function evaluateStoreOpen(schedule) {
    const sched = schedule || DEFAULT_SCHEDULE;
    const { dayKey, minutesNow } = nowKyivParts();
    const todayRange = String(sched[dayKey] || "").trim();
    const parts = todayRange.split(/[-–—]/).map((s) => s.trim());

    const findNextOpen = () => {
      const keys = WEEK_KEYS.map((k) => k[0]);
      const startIdx = keys.indexOf(dayKey);
      for (let i = 1; i <= 7; i++) {
        const nextKey = keys[(startIdx + i) % 7];
        const r = String(sched[nextKey] || "").trim();
        const p = r.split(/[-–—]/).map((s) => s.trim());
        if (p.length === 2 && parseTimeToMin(p[0]) !== null) return p[0];
      }
      return null;
    };

    if (parts.length !== 2 || todayRange.toLowerCase() === "closed") {
      const next = findNextOpen();
      return {
        state: "CLOSED",
        badgeText: next ? `Зачинено · Відкриється о ${next}` : "Зачинено сьогодні",
      };
    }

    const openMin = parseTimeToMin(parts[0]);
    const closeMin = parseTimeToMin(parts[1]);
    if (openMin === null || closeMin === null) {
      return { state: "CLOSED", badgeText: "Графік не вказано" };
    }

    if (minutesNow < openMin) {
      return { state: "CLOSED", badgeText: `Зачинено · Відкриється о ${parts[0]}` };
    }
    if (minutesNow >= closeMin) {
      const next = findNextOpen();
      return {
        state: "CLOSED",
        badgeText: next ? `Зачинено · Відкриється о ${next}` : "Зачинено",
      };
    }

    const left = closeMin - minutesNow;
    if (left <= 45) {
      return {
        state: "CLOSING_SOON",
        badgeText: `Зачиняється через ${left} хв (о ${parts[1]})`,
      };
    }
    return { state: "OPEN", badgeText: `Відчинено до ${parts[1]}` };
  }

  function daysBetweenIso(startIso, endIso) {
    const a = new Date(`${startIso}T00:00:00Z`);
    const b = new Date(`${endIso}T00:00:00Z`);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
    return Math.floor((b - a) / 86400000);
  }

  function calculateHumanaCycle() {
    const today = todayKyivIso();
    const len = Math.max(1, Number(state.humanaCycle.cycle_length_days) || 35);
    const finalPrice = Number(state.humanaCycle.final_sale_price_uah) || 26;
    const rawDiff = daysBetweenIso(state.humanaCycle.current_cycle_start || today, today);
    const dayIndex = ((rawDiff % len) + len) % len;
    const dayNumber = dayIndex + 1;
    const daysUntilNext = Math.max(0, len - dayNumber);
    const isFinalDay = dayIndex === len - 1;

    let phaseLabel = "Фіксовані ціни (Все по 75 / 55 / 35 грн)";
    if (isFinalDay) phaseLabel = `Фінальний розпродаж — «Все по ${finalPrice} грн»`;
    else if (dayIndex <= 13) phaseLabel = "Нова колекція (повна ціна)";
    else if (dayIndex <= 20) phaseLabel = "Знижки -10% / -20% / -30%";
    else if (dayIndex <= 27) phaseLabel = "Знижка -50% та «Щасливі півгодини»";

    return { dayNumber, len, daysUntilNext, phaseLabel, isFinalDay, finalPrice };
  }

  // --- Telegram & PWA Initialization ---
  function initPlatform() {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (tg && tg.initData) {
      tg.ready();
      tg.expand();
      try {
        tg.setHeaderColor("#0A0A0C");
        tg.setBackgroundColor("#0A0A0C");
      } catch (_) {}
      const tgUser = tg.initDataUnsafe && tg.initDataUnsafe.user;
      if (tgUser && tgUser.first_name) {
        state.playerName = tgUser.first_name;
      }
      $("envSubtitle").textContent = "Telegram Mini App · Львів";
      $("settingsEnvMode").textContent = "Telegram Mini App";
    } else {
      $("envSubtitle").textContent = "Safari PWA · Львів";
      $("settingsEnvMode").textContent = "Safari / Web PWA";
    }

    $("playerNameInput").value = state.playerName || "Гравець";
    $("settingsSupabaseStatus").textContent = HAS_SUPABASE ? "Підключено" : "Не налаштовано (config.js)";
    $("connBadge").textContent = HAS_SUPABASE ? "Supabase OK" : "Офлайн";
    $("connBadge").className = HAS_SUPABASE ? "badge badge-ok" : "badge badge-muted";

    applyAccessUi();
    if (!state.playerName) {
      $("nickModal").classList.remove("hidden");
    } else {
      syncWebUserProfile();
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  function detectWebDeviceModel() {
    const ua = navigator.userAgent || "";
    const isTg = Boolean(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData);
    const host = isTg ? "Telegram" : "Safari/Web";
    if (/iPhone/i.test(ua)) return `iPhone (${host})`;
    if (/iPad/i.test(ua)) return `iPad (${host})`;
    if (/Android/i.test(ua)) return `Android (${host})`;
    return `Web (${host})`;
  }

  function applyAccessUi() {
    $("navSecondHand").classList.toggle("hidden", !state.canSecondHand);
    $("navNotes").classList.toggle("hidden", !state.canNotes);
    $("btnAddNote").classList.toggle("hidden", !state.canCreateNotes);
    $("noteGroupSelect").classList.toggle("hidden", !state.canPickNoteGroup);
  }

  async function syncWebUserProfile() {
    if (!supabaseClient || !state.playerName) return;
    try {
      const { data: existing } = await supabaseClient
        .from("app_users")
        .select("*")
        .eq("id", state.playerId)
        .maybeSingle();

      const nowIso = new Date().toISOString();
      let userRow = existing;
      if (!userRow) {
        userRow = {
          id: state.playerId,
          nickname: state.playerName,
          device_model: detectWebDeviceModel(),
          can_secondhand: false,
          can_notes: false,
          groups_json: ["Усім"],
          last_seen_at: nowIso,
        };
        await supabaseClient.from("app_users").upsert(userRow);
      } else {
        await supabaseClient.from("app_users").upsert({
          ...userRow,
          nickname: state.playerName,
          device_model: detectWebDeviceModel(),
          last_seen_at: nowIso,
        });
      }

      const myGroupNames = Array.isArray(userRow.groups_json) ? userRow.groups_json : ["Усім"];
      const { data: allGroups } = await supabaseClient.from("app_groups").select("*");
      const matchedGroups = (allGroups || []).filter((g) => myGroupNames.includes(g.name));

      state.canSecondHand = Boolean(userRow.can_secondhand) || matchedGroups.some((g) => g.can_secondhand);
      state.canNotes = Boolean(userRow.can_notes) || matchedGroups.some((g) => g.can_notes);
      state.canCreateNotes = matchedGroups.some((g) => g.can_create_notes);
      state.canPickNoteGroup = matchedGroups.some((g) => g.can_pick_note_group);
      state.groups = myGroupNames;

      localStorage.setItem("lsvm_can_sh", state.canSecondHand ? "1" : "0");
      localStorage.setItem("lsvm_can_notes", state.canNotes ? "1" : "0");
      localStorage.setItem("lsvm_groups", JSON.stringify(state.groups));
      applyAccessUi();
      if (state.canNotes) loadSharedNotes();
    } catch (_) {}
  }

  async function loadSharedNotes() {
    if (!supabaseClient) return;
    try {
      const { data } = await supabaseClient
        .from("shared_notes")
        .select("*")
        .order("updated_at", { ascending: false });
      state.sharedNotes = (data || []).filter((n) => {
        const g = n.visibility_group || "Усім";
        return g === "Усім" || state.groups.includes(g);
      });
      renderSharedNotes();
    } catch (_) {}
  }

  function renderSharedNotes() {
    const box = $("notesListContainer");
    if (!box) return;
    box.innerHTML = "";
    if (!state.sharedNotes.length) {
      box.innerHTML = `<p class="muted">Поки немає нотаток</p>`;
      return;
    }
    state.sharedNotes.forEach((n) => {
      const card = document.createElement("div");
      card.className = "store-card";
      card.innerHTML = `
        <div class="row-between">
          <strong class="title-md">${escapeHtml(n.title)}</strong>
          <span class="badge badge-muted">${escapeHtml(n.visibility_group || "Усім")}</span>
        </div>
        ${n.body ? `<p class="muted">${escapeHtml(n.body)}</p>` : ""}
      `;
      box.appendChild(card);
    });
  }

  // --- Navigation ---
  function initTabs() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === target));
        if (target === "viewSecondHand") {
          ensureMapInitialized();
          setTimeout(() => state.map && state.map.resize(), 120);
        }
      });
    });
  }

  // =========================================================================
  // MODULE A: GUESS THE MUSIC MULTIPLAYER CLIENT
  // =========================================================================
  function showMusicPanel(panelId) {
    ["musicJoinPanel", "musicLobbyPanel", "musicPlayPanel", "musicRevealPanel"].forEach((id) => {
      $(id).classList.toggle("hidden", id !== panelId);
    });
  }

  function sendMusicPacket(type, payloadObj) {
    const packet = { type, payloadJson: JSON.stringify(payloadObj) };
    if (state.transport === "supabase" && state.realtimeChannel) {
      state.realtimeChannel.send({
        type: "broadcast",
        event: type,
        payload: packet,
      });
    } else if (state.transport === "lan" && state.lanSocket && state.lanSocket.readyState === WebSocket.OPEN) {
      state.lanSocket.send(JSON.stringify(packet));
    }
  }

  async function disconnectMusic() {
    clearInterval(state.roundTimerId);
    if (state.realtimeChannel && supabaseClient) {
      await supabaseClient.removeChannel(state.realtimeChannel);
    }
    state.realtimeChannel = null;
    if (state.lanSocket) {
      state.lanSocket.close();
      state.lanSocket = null;
    }
    state.transport = null;
    state.roomCode = "";
    showMusicPanel("musicJoinPanel");
  }

  async function joinSupabaseMusicRoom() {
    if (!supabaseClient) {
      showToast("Додай SUPABASE_URL та SUPABASE_ANON_KEY у web_client/config.js");
      return;
    }
    const code = $("roomCodeInput").value.trim().toUpperCase();
    if (code.length < 4) {
      showToast("Введіть 4-символьний код кімнати");
      return;
    }
    state.playerName = $("playerNameInput").value.trim() || "iPhone Гравець";

    await disconnectMusic();
    state.roomCode = code;
    state.transport = "supabase";

    const channel = supabaseClient.channel(`room:${code}`, {
      config: { broadcast: { self: false } },
    });

    const events = ["LOBBY_STATE", "ROUND_START", "ROUND_UPDATE", "ROUND_END"];
    events.forEach((evt) => {
      channel.on("broadcast", { event: evt }, ({ payload }) => {
        const rawJson = payload && payload.payloadJson ? payload.payloadJson : JSON.stringify(payload);
        handleMusicPacket(evt, rawJson);
      });
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        $("lobbyRoomCode").textContent = code;
        showMusicPanel("musicLobbyPanel");
        sendMusicPacket("PLAYER_JOIN", {
          playerId: state.playerId,
          playerName: state.playerName,
        });
        showToast(`Підключено до кімнати ${code}`);
      }
    });

    state.realtimeChannel = channel;
  }

  async function joinLanMusicRoom() {
    const rawAddr = $("lanAddressInput").value.trim().replace(/^ws:\/\//, "").replace(/^http:\/\//, "");
    if (!rawAddr) {
      showToast("Введіть IP-адресу хоста (напр. 192.168.43.1:8765)");
      return;
    }
    state.playerName = $("playerNameInput").value.trim() || "iPhone Гравець";
    const target = rawAddr.includes(":") ? rawAddr : `${rawAddr}:8765`;

    await disconnectMusic();
    state.transport = "lan";
    state.roomCode = "LAN";

    const ws = new WebSocket(`ws://${target}/room`);
    ws.onopen = () => {
      $("lobbyRoomCode").textContent = target;
      showMusicPanel("musicLobbyPanel");
      sendMusicPacket("PLAYER_JOIN", {
        playerId: state.playerId,
        playerName: state.playerName,
      });
      showToast(`Підключено до LAN ${target}`);
    };
    ws.onmessage = (ev) => {
      try {
        const pkt = JSON.parse(ev.data);
        handleMusicPacket(pkt.type, pkt.payloadJson);
      } catch (_) {}
    };
    ws.onerror = () => showToast("Помилка підключення до LAN WebSocket");
    state.lanSocket = ws;
  }

  function handleMusicPacket(type, payloadJson) {
    let data = null;
    try {
      data = typeof payloadJson === "string" ? JSON.parse(payloadJson) : payloadJson;
    } catch (_) {
      return;
    }

    if (type === "LOBBY_STATE") {
      $("lobbyPlaylist").textContent = data.playlistName || "—";
      $("lobbyMode").textContent = data.mode === "FREE_TEXT" ? "Вільний ввід" : "4 варіанти";
      $("lobbyRounds").textContent = String(data.totalRounds || 10);
      renderPlayersList($("lobbyPlayersList"), data.players || []);
    } else if (type === "ROUND_START") {
      state.currentRoundIndex = data.roundIndex || 1;
      state.totalRounds = data.totalRounds || 10;
      state.quizMode = data.mode || "MULTIPLE_CHOICE";
      state.remainingSec = data.durationSec || 30;
      state.roundStartMs = Date.now();
      state.hasSubmitted = false;

      $("playRoundTitle").textContent = `Раунд ${state.currentRoundIndex} / ${state.totalRounds}`;
      $("playFeedback").classList.add("hidden");
      $("guessArtistInput").value = "";
      $("guessArtistInput").disabled = false;
      $("btnSubmitFreeText").disabled = false;
      state.maxAttempts = Number(data.maxAttempts) || 0;
      state.attemptsUsed = 0;
      state.hasVotedSkip = false;
      $("btnVoteSkip").disabled = false;
      $("btnVoteSkip").textContent = "⏭ Скіп";

      if (state.quizMode === "MULTIPLE_CHOICE") {
        $("playFreeTextBox").classList.add("hidden");
        const box = $("playChoiceBox");
        box.classList.remove("hidden");
        box.innerHTML = "";
        (data.options || []).forEach((opt) => {
          const btn = document.createElement("button");
          btn.className = "choice-btn";
          btn.textContent = opt;
          btn.addEventListener("click", () => submitChoiceGuess(opt));
          box.appendChild(btn);
        });
      } else {
        $("playChoiceBox").classList.add("hidden");
        $("playFreeTextBox").classList.remove("hidden");
      }

      showMusicPanel("musicPlayPanel");
      startRoundTimer(state.remainingSec);
    } else if (type === "ROUND_UPDATE") {
      if (typeof data.skipVotesCount === "number" && typeof data.skipVotesRequired === "number") {
        $("btnVoteSkip").textContent = `⏭ Скіп (${data.skipVotesCount}/${data.skipVotesRequired})`;
      }
      const me = (data.leaderboard || []).find((p) => p.playerId === state.playerId);
      if (me && me.hasAnsweredCurrentRound) {
        const fb = $("playFeedback");
        fb.textContent = me.lastRoundScore > 0 ? `Зараховано! +${me.lastRoundScore} б.` : "Мимо (0 б.)";
        fb.classList.remove("hidden");
      }
    } else if (type === "ROUND_END") {
      clearInterval(state.roundTimerId);
      $("revealBadge").textContent = data.isMatchFinished
        ? "МАТЧ ЗАВЕРШЕНО"
        : `ВІДПОВІДЬ · РАУНД ${data.roundIndex}`;
      $("revealTitle").textContent = data.correctTitle || "—";
      $("revealArtist").textContent = data.correctArtist || "—";

      const img = $("revealArtwork");
      if (data.artworkUrl) {
        img.src = data.artworkUrl;
        img.classList.remove("hidden");
      } else {
        img.classList.add("hidden");
      }

      renderPlayersList($("revealLeaderboard"), data.leaderboard || [], true);
      $("btnRevealLeave").classList.toggle("hidden", !data.isMatchFinished);
      showMusicPanel("musicRevealPanel");
    }
  }

  function renderPlayersList(container, players, showScores = false) {
    container.innerHTML = "";
    const sorted = [...players].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
    sorted.forEach((p, idx) => {
      const row = document.createElement("div");
      row.className = "stat-row";
      const left = document.createElement("span");
      left.textContent = showScores
        ? `${idx + 1}. ${p.playerName}`
        : p.isHost
        ? `${p.playerName} (Хост)`
        : p.playerName;
      const right = document.createElement("strong");
      if (showScores) {
        const bonus = p.lastRoundScore > 0 ? ` (+${p.lastRoundScore})` : "";
        right.textContent = `${p.totalScore || 0}${bonus}`;
        if (p.lastRoundScore > 0) right.style.color = "var(--success)";
      } else {
        right.textContent = "Готовий";
        right.style.color = "var(--success)";
      }
      row.append(left, right);
      container.appendChild(row);
    });
  }

  function startRoundTimer(durationSec) {
    clearInterval(state.roundTimerId);
    let left = durationSec;
    const updateUi = () => {
      $("playTimer").textContent = `${left}с`;
      $("playProgressBar").style.width = `${Math.max(0, (left / durationSec) * 100)}%`;
      const color = left <= 5 ? "var(--danger)" : left <= 10 ? "var(--warning)" : "var(--accent)";
      $("playTimer").style.color = color;
      $("playProgressBar").style.background = color;
    };
    updateUi();
    state.roundTimerId = setInterval(() => {
      left = Math.max(0, left - 1);
      updateUi();
      if (left <= 0) clearInterval(state.roundTimerId);
    }, 1000);
  }

  function submitChoiceGuess(choiceText) {
    if (state.hasSubmitted) return;
    state.hasSubmitted = true;
    const elapsedSec = Math.min(30, Math.max(0, (Date.now() - state.roundStartMs) / 1000));
    document.querySelectorAll("#playChoiceBox .choice-btn").forEach((b) => (b.disabled = true));

    sendMusicPacket("PLAYER_GUESS", {
      playerId: state.playerId,
      playerName: state.playerName,
      roundIndex: state.currentRoundIndex,
      choiceText,
      artistInput: "",
      titleInput: "",
      elapsedSec,
    });
    const fb = $("playFeedback");
    fb.textContent = "Відповідь надіслано…";
    fb.classList.remove("hidden");
  }

  function submitFreeTextGuess() {
    if (state.hasSubmitted) return;
    const combined = $("guessArtistInput").value.trim();
    if (!combined) return;

    state.attemptsUsed = (state.attemptsUsed || 0) + 1;
    const reachedLimit = state.maxAttempts > 0 && state.attemptsUsed >= state.maxAttempts;
    if (reachedLimit) {
      state.hasSubmitted = true;
      $("guessArtistInput").disabled = true;
      $("btnSubmitFreeText").disabled = true;
    }
    $("guessArtistInput").value = "";

    const elapsedSec = Math.min(30, Math.max(0, (Date.now() - state.roundStartMs) / 1000));
    sendMusicPacket("PLAYER_GUESS", {
      playerId: state.playerId,
      playerName: state.playerName,
      roundIndex: state.currentRoundIndex,
      choiceText: null,
      artistInput: combined,
      titleInput: "",
      elapsedSec,
    });
    const fb = $("playFeedback");
    fb.textContent = "Перевіряємо…";
    fb.classList.remove("hidden");
  }

  // =========================================================================
  // MODULE C: SECOND-HAND MAP & HUMANA 35-DAY CYCLE
  // =========================================================================
  async function loadSecondHandData() {
    // 1. Load offline seed first so UI is never empty
    try {
      const resp = await fetch("./data/seed_secondhands.json");
      if (resp.ok) {
        const seed = await resp.json();
        if (seed.humanaCycle) {
          state.humanaCycle = {
            current_cycle_start: seed.humanaCycle.currentCycleStart,
            cycle_length_days: seed.humanaCycle.cycleLengthDays,
            final_sale_price_uah: seed.humanaCycle.finalSalePriceUah,
          };
        }
        state.stores = (seed.stores || []).map((s) => ({
          id: s.id,
          name: s.name,
          chain_type: s.chainType,
          address: s.address || "",
          latitude: s.latitude,
          longitude: s.longitude,
          last_restock_date: s.lastRestockDate,
          cycle_days: s.cycleDays || 35,
          manual_promo_override: null,
          schedule_json: s.schedule || DEFAULT_SCHEDULE,
          notes: s.notes || "",
        }));
      }
    } catch (_) {}

    renderSecondHandUi();

    // 2. Pull live data from Supabase if configured
    if (supabaseClient) {
      await syncSecondHandsFromSupabase(true);
    }
  }

  async function syncSecondHandsFromSupabase(silent = false) {
    if (!supabaseClient) {
      if (!silent) showToast("Supabase не налаштовано");
      return;
    }
    try {
      const [cycleRes, storesRes] = await Promise.all([
        supabaseClient.from("humana_global_cycle").select("*").eq("id", 1).maybeSingle(),
        supabaseClient.from("second_hand_stores").select("*").order("last_restock_date", { ascending: false }),
      ]);
      if (cycleRes.data) state.humanaCycle = cycleRes.data;
      if (storesRes.data && storesRes.data.length > 0) state.stores = storesRes.data;
      renderSecondHandUi();
      if (!silent) showToast(`Синхронізовано ${state.stores.length} магазинів`);
    } catch (err) {
      if (!silent) showToast("Офлайн-режим: використано локальну базу");
    }
  }

  function getFilteredStores() {
    const today = todayKyivIso();
    return state.stores
      .map((s) => ({
        ...s,
        openStatus: evaluateStoreOpen(s.schedule_json),
        daysSinceRestock: Math.max(0, daysBetweenIso(s.last_restock_date, today)),
      }))
      .filter((s) => {
        if (state.onlyHumana && s.chain_type !== "HUMANA") return false;
        if (state.onlyOpen && s.openStatus.state === "CLOSED") return false;
        if (state.restockWithinDays !== null && s.daysSinceRestock > state.restockWithinDays) return false;
        return true;
      })
      .sort((a, b) => a.daysSinceRestock - b.daysSinceRestock || a.name.localeCompare(b.name));
  }

  function renderSecondHandUi() {
    // Humana banner
    const cycle = calculateHumanaCycle();
    $("humanaCycleMeta").textContent = `HUMANA · День ${cycle.dayNumber}/${cycle.len} · До завозу ${cycle.daysUntilNext} дн.`;
    $("humanaCyclePhase").textContent = cycle.phaseLabel;

    const filtered = getFilteredStores();

    // Update map GeoJSON if ready
    if (state.map && state.mapReady) {
      const src = state.map.getSource("stores");
      if (src) src.setData(buildGeoJson(filtered));
    }

    // Update list view
    const listEl = $("storeListContainer");
    listEl.innerHTML = "";
    filtered.forEach((store) => {
      const meta = CHAIN_META[store.chain_type] || CHAIN_META.MIXED;
      const card = document.createElement("div");
      card.className = "store-card";
      const statusClass =
        store.openStatus.state === "OPEN"
          ? "var(--success)"
          : store.openStatus.state === "CLOSING_SOON"
          ? "var(--warning)"
          : "var(--danger)";
      const promoLine = store.manual_promo_override || "";

      card.innerHTML = `
        <div class="row-between">
          <strong class="title-md">${escapeHtml(store.name)}</strong>
          <span class="badge" style="background:${meta.color}28;color:${meta.color}">${meta.label}</span>
        </div>
        ${store.address ? `<p class="muted">${escapeHtml(store.address)}</p>` : ""}
        <div class="row-between" style="font-size:12px;">
          <strong style="color:${statusClass}">${escapeHtml(store.openStatus.badgeText)}</strong>
          <span class="muted">Завоз: ${store.daysSinceRestock} дн. тому</span>
        </div>
        ${promoLine ? `<div style="font-size:13px;color:var(--accent)">${escapeHtml(promoLine)}</div>` : ""}
      `;
      card.addEventListener("click", () => openStoreDetail(store));
      listEl.appendChild(card);
    });
  }

  function buildGeoJson(stores) {
    return {
      type: "FeatureCollection",
      features: stores.map((s) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [s.longitude, s.latitude] },
        properties: { id: s.id, name: s.name, chain_type: s.chain_type },
      })),
    };
  }

  const ESRI_SAT_STYLE = {
    version: 8,
    sources: {
      "esri-sat": {
        type: "raster",
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
        tileSize: 256,
      },
    },
    layers: [{ id: "esri-sat-layer", type: "raster", source: "esri-sat" }],
  };

  function addStoresLayer(map) {
    if (!map.getSource("stores")) {
      map.addSource("stores", {
        type: "geojson",
        data: buildGeoJson(getFilteredStores()),
      });
    }
    if (!map.getLayer("stores-circles")) {
      map.addLayer({
        id: "stores-circles",
        type: "circle",
        source: "stores",
        paint: {
          "circle-radius": 9,
          "circle-color": [
            "match",
            ["get", "chain_type"],
            "HUMANA", "#3B82F6",
            "WEIGHT", "#2ED573",
            "PIECE", "#FFB020",
            "#E6FF3F",
          ],
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2.5,
        },
      });
    }
  }

  function ensureMapInitialized() {
    if (state.map || typeof window.maplibregl === "undefined") return;
    const map = new window.maplibregl.Map({
      container: "secondHandMap",
      center: [24.0297, 49.8397],
      zoom: 12.2,
      style: state.isSatellite ? ESRI_SAT_STYLE : "https://tiles.openfreemap.org/styles/dark",
    });

    map.on("style.load", () => {
      state.mapReady = true;
      addStoresLayer(map);
    });

    map.on("load", () => {
      state.mapReady = true;
      addStoresLayer(map);

      map.on("click", "stores-circles", (e) => {
        const feat = e.features && e.features[0];
        if (!feat) return;
        const found = getFilteredStores().find((s) => s.id === feat.properties.id);
        if (found) openStoreDetail(found);
      });

      map.on("contextmenu", (e) => {
        openStoreEditor(null, e.lngLat.lat, e.lngLat.lng);
      });
    });

    state.map = map;
  }

  function openStoreDetail(store) {
    state.selectedStoreId = store.id;
    const meta = CHAIN_META[store.chain_type] || CHAIN_META.MIXED;
    const cycle = calculateHumanaCycle();

    $("detailName").textContent = store.name;
    $("detailAddress").textContent = store.address || "Львів";
    $("detailChainBadge").textContent = meta.label;
    $("detailChainBadge").style.background = `${meta.color}28`;
    $("detailChainBadge").style.color = meta.color;

    const pill = $("detailOpenBadge");
    pill.textContent = store.openStatus.badgeText;
    pill.className =
      "status-pill " +
      (store.openStatus.state === "OPEN"
        ? "status-open"
        : store.openStatus.state === "CLOSING_SOON"
        ? "status-soon"
        : "status-closed");

    $("detailRestock").textContent = `${store.last_restock_date} (${store.daysSinceRestock} дн. тому)`;

    const promo = store.manual_promo_override || "";
    $("detailPromoRow").classList.toggle("hidden", !promo);
    $("detailPromo").textContent = promo;
    $("detailNotes").textContent = store.notes || "";
    $("quickPromoInput").value = store.manual_promo_override || "";

    const schedBox = $("detailSchedule");
    schedBox.innerHTML = "";
    WEEK_KEYS.forEach(([key, label]) => {
      const val = (store.schedule_json && store.schedule_json[key]) || "—";
      const row = document.createElement("div");
      row.className = "stat-row";
      row.innerHTML = `<span>${label}</span><strong>${val === "closed" ? "Вихідний" : escapeHtml(val)}</strong>`;
      schedBox.appendChild(row);
    });

    $("storeDetailModal").classList.remove("hidden");
  }

  function openStoreEditor(store, lat = 49.8397, lng = 24.0297) {
    $("storeDetailModal").classList.add("hidden");
    state.editorStoreId = store ? store.id : null;
    state.editorLat = store ? store.latitude : lat;
    state.editorLng = store ? store.longitude : lng;

    $("editorTitle").textContent = store ? "Редагувати секонд" : "Новий секонд-хенд";
    $("editorCoords").textContent = `Координати: ${state.editorLat.toFixed(5)}, ${state.editorLng.toFixed(5)}`;
    $("edName").value = store ? store.name : "";
    $("edChain").value = store ? store.chain_type : "WEIGHT";
    $("edAddress").value = store ? store.address || "" : "";
    $("edRestock").value = store ? store.last_restock_date : todayKyivIso();
    $("edCycle").value = store ? store.cycle_days : 7;
    $("edPromo").value = store ? store.manual_promo_override || "" : "";
    $("edNotes").value = store ? store.notes || "" : "";

    const sched = (store && store.schedule_json) || DEFAULT_SCHEDULE;
    const grid = $("edScheduleFields");
    grid.innerHTML = "";
    WEEK_KEYS.forEach(([key, label]) => {
      const wrap = document.createElement("div");
      wrap.innerHTML = `<label class="label-small">${label}</label><input id="edSched_${key}" class="input" value="${escapeHtml(sched[key] || "09:00-20:00")}" />`;
      grid.appendChild(wrap);
    });

    $("storeEditorModal").classList.remove("hidden");
  }

  async function saveStoreFromEditor() {
    const name = $("edName").value.trim();
    if (name.length < 2) {
      showToast("Введіть назву магазину");
      return;
    }

    const schedule = {};
    WEEK_KEYS.forEach(([key]) => {
      schedule[key] = $(`edSched_${key}`).value.trim() || "closed";
    });

    const id = state.editorStoreId || crypto.randomUUID();
    const record = {
      id,
      name,
      chain_type: $("edChain").value,
      address: $("edAddress").value.trim() || null,
      latitude: state.editorLat,
      longitude: state.editorLng,
      last_restock_date: $("edRestock").value || todayKyivIso(),
      cycle_days: Number($("edCycle").value) || 7,
      manual_promo_override: $("edPromo").value.trim() || null,
      manual_promo_updated_at: $("edPromo").value.trim() ? new Date().toISOString() : null,
      schedule_json: schedule,
      notes: $("edNotes").value.trim() || null,
      created_by: state.playerName,
    };

    const idx = state.stores.findIndex((s) => s.id === id);
    if (idx >= 0) state.stores[idx] = record;
    else state.stores.unshift(record);

    $("storeEditorModal").classList.add("hidden");
    renderSecondHandUi();

    if (supabaseClient) {
      const { error } = await supabaseClient.from("second_hand_stores").upsert(record);
      if (error) showToast("Збережено локально (помилка хмари)");
      else showToast(`Збережено в Supabase: ${name}`);
    } else {
      showToast(`Збережено локально: ${name}`);
    }
  }

  async function quickUpdateStore(promoText, newRestockIso) {
    const store = state.stores.find((s) => s.id === state.selectedStoreId);
    if (!store) return;
    const updated = {
      ...store,
      manual_promo_override: promoText.trim() || null,
      manual_promo_updated_at: promoText.trim() ? new Date().toISOString() : null,
      last_restock_date: newRestockIso || store.last_restock_date,
    };
    const idx = state.stores.findIndex((s) => s.id === store.id);
    if (idx >= 0) state.stores[idx] = updated;
    $("storeDetailModal").classList.add("hidden");
    renderSecondHandUi();

    if (supabaseClient) {
      await supabaseClient.from("second_hand_stores").upsert(updated);
    }
    showToast("Оновлено для всіх друзів");
  }

  async function saveHumanaCycleUpdate() {
    const startIso = $("humanaStartInput").value || todayKyivIso();
    const finalPrice = Number($("humanaFinalPriceInput").value) || 26;
    state.humanaCycle = {
      id: 1,
      current_cycle_start: startIso,
      cycle_length_days: 35,
      final_sale_price_uah: finalPrice,
    };
    $("humanaModal").classList.add("hidden");
    renderSecondHandUi();

    if (supabaseClient) {
      await supabaseClient.from("humana_global_cycle").upsert(state.humanaCycle);
    }
    showToast("Цикл HUMANA оновлено");
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Wire Event Listeners ---
  function bindEvents() {
    $("btnJoinSupabase").addEventListener("click", joinSupabaseMusicRoom);
    $("btnJoinLan").addEventListener("click", joinLanMusicRoom);
    $("btnLeaveRoom").addEventListener("click", disconnectMusic);
    $("btnRevealLeave").addEventListener("click", disconnectMusic);
    $("btnSubmitFreeText").addEventListener("click", submitFreeTextGuess);
    $("btnVoteSkip").addEventListener("click", () => {
      if (state.hasVotedSkip) return;
      state.hasVotedSkip = true;
      $("btnVoteSkip").disabled = true;
      sendMusicPacket("VOTE_SKIP", {
        playerId: state.playerId,
        roundIndex: state.currentRoundIndex,
      });
    });
    $("btnSyncStores").addEventListener("click", () => syncSecondHandsFromSupabase(false));

    // Second-Hand filters
    $("chipOnlyHumana").addEventListener("click", (e) => {
      state.onlyHumana = !state.onlyHumana;
      e.currentTarget.classList.toggle("active", state.onlyHumana);
      renderSecondHandUi();
    });
    $("chipOnlyOpen").addEventListener("click", (e) => {
      state.onlyOpen = !state.onlyOpen;
      e.currentTarget.classList.toggle("active", state.onlyOpen);
      renderSecondHandUi();
    });
    ["chipRestock1", "chipRestock3", "chipRestock7"].forEach((id) => {
      $(id).addEventListener("click", (e) => {
        const days = Number(e.currentTarget.dataset.days);
        state.restockWithinDays = state.restockWithinDays === days ? null : days;
        ["chipRestock1", "chipRestock3", "chipRestock7"].forEach((cid) => {
          $(cid).classList.toggle("active", state.restockWithinDays === Number($(cid).dataset.days));
        });
        renderSecondHandUi();
      });
    });

    $("btnToggleSatellite").addEventListener("click", (e) => {
      state.isSatellite = !state.isSatellite;
      e.currentTarget.classList.toggle("active", state.isSatellite);
      if (state.map) {
        state.map.setStyle(state.isSatellite ? ESRI_SAT_STYLE : "https://tiles.openfreemap.org/styles/dark");
      }
    });

    $("btnOnboardingSave").addEventListener("click", async () => {
      const n = $("onboardingNickInput").value.trim();
      if (n.length < 2) return;
      state.playerName = n;
      localStorage.setItem("lsvm_nickname", n);
      $("playerNameInput").value = n;
      $("nickModal").classList.add("hidden");
      await syncWebUserProfile();
    });

    $("btnAddNote").addEventListener("click", () => {
      $("noteTitleInput").value = "";
      $("noteBodyInput").value = "";
      $("noteEditorModal").classList.remove("hidden");
    });
    $("btnNoteCancel").addEventListener("click", () => $("noteEditorModal").classList.add("hidden"));
    $("btnNoteSave").addEventListener("click", async () => {
      const title = $("noteTitleInput").value.trim();
      if (!title || !supabaseClient) return;
      const item = {
        id: crypto.randomUUID(),
        title,
        body: $("noteBodyInput").value.trim(),
        visibility_group: $("noteGroupSelect").value || "Усім",
        created_by: state.playerName || "iPhone",
      };
      $("noteEditorModal").classList.add("hidden");
      await supabaseClient.from("shared_notes").upsert(item);
      await loadSharedNotes();
      showToast("Нотатку збережено");
    });

    $("btnToggleMapList").addEventListener("click", () => {
      state.viewMode = state.viewMode === "map" ? "list" : "map";
      $("btnToggleMapList").textContent = state.viewMode === "map" ? "Список" : "Карта";
      $("mapContainer").classList.toggle("hidden", state.viewMode !== "map");
      $("storeListContainer").classList.toggle("hidden", state.viewMode !== "list");
      if (state.viewMode === "map") {
        ensureMapInitialized();
        setTimeout(() => state.map && state.map.resize(), 100);
      }
    });

    $("btnAddStore").addEventListener("click", () => openStoreEditor(null));
    $("btnDetailClose").addEventListener("click", () => $("storeDetailModal").classList.add("hidden"));
    $("btnDetailEdit").addEventListener("click", () => {
      const store = state.stores.find((s) => s.id === state.selectedStoreId);
      if (store) openStoreEditor(store);
    });
    $("btnQuickSavePromo").addEventListener("click", () => {
      quickUpdateStore($("quickPromoInput").value, null);
    });
    $("btnQuickRestockToday").addEventListener("click", () => {
      quickUpdateStore($("quickPromoInput").value, todayKyivIso());
    });

    $("btnCopyMonFri").addEventListener("click", () => {
      const monVal = $("edSched_mon").value;
      ["tue", "wed", "thu", "fri"].forEach((k) => {
        $(`edSched_${k}`).value = monVal;
      });
    });
    $("btnEditorCancel").addEventListener("click", () => $("storeEditorModal").classList.add("hidden"));
    $("btnEditorSave").addEventListener("click", saveStoreFromEditor);

    $("btnUpdateHumana").addEventListener("click", () => {
      $("humanaStartInput").value = state.humanaCycle.current_cycle_start || todayKyivIso();
      $("humanaFinalPriceInput").value = state.humanaCycle.final_sale_price_uah || 26;
      $("humanaModal").classList.remove("hidden");
    });
    $("btnHumanaCancel").addEventListener("click", () => $("humanaModal").classList.add("hidden"));
    $("btnHumanaSave").addEventListener("click", saveHumanaCycleUpdate);
  }

  // ---------- Themes & Animated Splash ----------
  const THEME_KEYS = ["light", "dark", "random"];
  let webThemeMode = localStorage.getItem("lsvm_theme_mode") || "light";
  let webThemeSeed = Number(localStorage.getItem("lsvm_theme_seed") || 42);

  function clearInlineThemeVars() {
    const vars = ["--bg", "--surface", "--surface-2", "--border", "--text", "--muted", "--accent", "--accent-on"];
    vars.forEach((v) => document.documentElement.style.removeProperty(v));
  }

  function applyStructuredRandomWebTheme(seed) {
    let s = (seed * 2654435761 + 1013904223) >>> 0;
    const next = () => {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const hue = Math.floor(next() * 360);
    const isDark = next() > 0.5;
    const offset = isDark ? [0, 38, 150][Math.floor(next() * 3)] : (next() > 0.5 ? 0 : 22);
    const accentHue = (hue + offset) % 360;
    const root = document.documentElement.style;
    if (isDark) {
      root.setProperty("--bg", `hsl(${hue}, 24%, 6%)`);
      root.setProperty("--surface", `hsl(${hue}, 22%, 11%)`);
      root.setProperty("--surface-2", `hsl(${hue}, 24%, 16%)`);
      root.setProperty("--border", `hsl(${hue}, 22%, 25%)`);
      root.setProperty("--text", `hsl(${hue}, 10%, 95%)`);
      root.setProperty("--muted", `hsl(${hue}, 12%, 65%)`);
      root.setProperty("--accent", `hsl(${accentHue}, 84%, 64%)`);
      root.setProperty("--accent-on", "#0D0E12");
    } else {
      root.setProperty("--bg", `hsl(${hue}, 30%, 96%)`);
      root.setProperty("--surface", "#FFFFFF");
      root.setProperty("--surface-2", `hsl(${hue}, 34%, 92%)`);
      root.setProperty("--border", `hsl(${hue}, 26%, 84%)`);
      root.setProperty("--text", `hsl(${hue}, 28%, 14%)`);
      root.setProperty("--muted", `hsl(${hue}, 16%, 42%)`);
      root.setProperty("--accent", `hsl(${accentHue}, 62%, 47%)`);
      root.setProperty("--accent-on", "#FFFFFF");
    }
  }

  function applyWebTheme(mode, seed) {
    webThemeMode = THEME_KEYS.includes(mode) ? mode : "light";
    webThemeSeed = seed;
    localStorage.setItem("lsvm_theme_mode", webThemeMode);
    localStorage.setItem("lsvm_theme_seed", String(webThemeSeed));
    clearInlineThemeVars();
    document.documentElement.removeAttribute("data-theme");
    if (webThemeMode === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else if (webThemeMode === "random") {
      applyStructuredRandomWebTheme(webThemeSeed);
    }
    const btnCycle = $("btnThemeCycle");
    const btnReroll = $("btnThemeReroll");
    if (btnCycle) {
      btnCycle.textContent = webThemeMode === "light" ? "☀️" : webThemeMode === "dark" ? "🌙" : "🎨";
    }
    if (btnReroll) {
      btnReroll.classList.toggle("hidden", webThemeMode !== "random");
    }
  }

  function initThemeAndSplash() {
    applyWebTheme(webThemeMode, webThemeSeed);
    const btnCycle = $("btnThemeCycle");
    const btnReroll = $("btnThemeReroll");
    if (btnCycle) {
      btnCycle.addEventListener("click", () => {
        const nextIdx = (THEME_KEYS.indexOf(webThemeMode) + 1) % THEME_KEYS.length;
        applyWebTheme(THEME_KEYS[nextIdx], webThemeSeed);
      });
    }
    if (btnReroll) {
      btnReroll.addEventListener("click", () => {
        applyWebTheme("random", webThemeSeed + 1 + (Date.now() % 97));
      });
    }
    const splash = $("splashOverlay");
    if (splash) {
      setTimeout(() => {
        splash.classList.add("fade-out");
        setTimeout(() => splash.remove(), 380);
      }, 1150);
    }
  }

  // Boot
  initThemeAndSplash();
  initPlatform();
  initTabs();
  bindEvents();
  loadSecondHandData();
})();
