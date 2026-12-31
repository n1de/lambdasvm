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
    avatarUrl: localStorage.getItem("lsvm_avatar") || "",
    coins: parseInt(localStorage.getItem("lsvm_coins") || "0", 10) || 0,
    ownedCosmetics: JSON.parse(localStorage.getItem("lsvm_owned_cosmetics") || "[]"),
    avatarFrame: localStorage.getItem("lsvm_avatar_frame") || "none",
    nickStyle: localStorage.getItem("lsvm_nick_style") || "none",
    customTag: localStorage.getItem("lsvm_custom_tag") || "",
    tagStyle: localStorage.getItem("lsvm_tag_style") || "none",
    profileBanner: localStorage.getItem("lsvm_profile_banner") || "none",
    bannerUrl: localStorage.getItem("lsvm_banner_url") || "",
    winSoundUrl: localStorage.getItem("lsvm_win_sound_url") || "",
    musicNick: localStorage.getItem("lsvm_music_nick") || localStorage.getItem("lsvm_nickname") || "Гравець",
    canSecondHand: localStorage.getItem("lsvm_can_sh") === "1",
    canNotes: localStorage.getItem("lsvm_can_notes") === "1",
    groups: JSON.parse(localStorage.getItem("lsvm_groups") || '["Усім"]'),
    isSatellite: false,
    notesMapMode: true,
    notesSatellite: false,
    pickingNotePin: false,
    draftNoteLat: null,
    draftNoteLng: null,
    draftNoteColor: "#E05263",
    selectedNoteId: null,
    notesMap: null,
    notesMapReady: false,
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

    $("playerNameInput").value = state.musicNick || state.playerName || "Гравець";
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

  async function registerOrRecoverWebUser(nick, pin) {
    state.playerName = nick;
    localStorage.setItem("lsvm_nickname", nick);
    localStorage.setItem("lsvm_pin", pin);
    if (!localStorage.getItem("lsvm_music_nick")) {
      state.musicNick = nick;
      localStorage.setItem("lsvm_music_nick", nick);
      $("playerNameInput").value = nick;
    }
    if (!supabaseClient) return;
    try {
      const { data: allUsers } = await supabaseClient.from("app_users").select("*");
      const matched = (allUsers || []).find(
        (u) => String(u.nickname || "").toLowerCase() === nick.toLowerCase() && String(u.pin_code || "") === pin
      );
      const nowIso = new Date().toISOString();
      if (matched) {
        state.playerId = matched.id;
        localStorage.setItem("lsvm_device_id", matched.id);
        await supabaseClient.from("app_users").upsert({
          ...matched,
          device_model: detectWebDeviceModel(),
          last_seen_at: nowIso,
        });
      } else {
        await supabaseClient.from("app_users").upsert({
          id: state.playerId,
          nickname: nick,
          pin_code: pin,
          device_model: detectWebDeviceModel(),
          is_approved: false,
          is_blocked: false,
          can_secondhand: false,
          can_notes: false,
          groups_json: ["Усім"],
          last_seen_at: nowIso,
        });
      }
      localStorage.setItem("lsvm_synced_once", "1");
      await syncWebUserProfile();
    } catch (_) {}
  }

  const SHOP_CATALOG = [
    { id: "none", cat: "AVATAR_FRAME", title: "Звичайна", price: 0 },
    { id: "frame_neon", cat: "AVATAR_FRAME", title: "Неон теми", price: 50 },
    { id: "frame_gold", cat: "AVATAR_FRAME", title: "Золото", price: 120 },
    { id: "frame_double_lambda", cat: "AVATAR_FRAME", title: "Подвійне Λ-кільце", price: 140 },
    { id: "frame_fire_ice", cat: "AVATAR_FRAME", title: "Вогонь і лід", price: 150 },
    { id: "frame_ice_crystal", cat: "AVATAR_FRAME", title: "Крижаний кристал", price: 160 },
    { id: "frame_radar", cat: "AVATAR_FRAME", title: "Радар", price: 180 },
    { id: "frame_garland", cat: "AVATAR_FRAME", title: "Неонова гірлянда", price: 210 },
    { id: "frame_glitch", cat: "AVATAR_FRAME", title: "Глітч-злам", price: 220 },
    { id: "frame_electric", cat: "AVATAR_FRAME", title: "Електрична дуга", price: 260 },
    { id: "frame_rainbow", cat: "AVATAR_FRAME", title: "Райдужна RGB", price: 300 },
    { id: "none", cat: "NICK_STYLE", title: "Звичайний", price: 0 },
    { id: "nick_red", cat: "NICK_STYLE", title: "Червоний неон", price: 60 },
    { id: "nick_lime", cat: "NICK_STYLE", title: "Лайм", price: 60 },
    { id: "nick_gold", cat: "NICK_STYLE", title: "Золотий", price: 120 },
    { id: "nick_frost", cat: "NICK_STYLE", title: "Морозний", price: 150 },
    { id: "nick_pulse", cat: "NICK_STYLE", title: "Неон-пульс", price: 180 },
    { id: "nick_champagne", cat: "NICK_STYLE", title: "Шампанське", price: 190 },
    { id: "nick_chrome", cat: "NICK_STYLE", title: "Хром / металік", price: 200 },
    { id: "nick_wave", cat: "NICK_STYLE", title: "Хвильовий перелив", price: 240 },
    { id: "nick_rainbow", cat: "NICK_STYLE", title: "Райдужний", price: 250 },
    { id: "none", cat: "TAG_STYLE", title: "Без тегу", price: 0 },
    { id: "tag_red", cat: "TAG_STYLE", title: "Червона рамка", price: 100 },
    { id: "tag_purple", cat: "TAG_STYLE", title: "Фіолетова рамка", price: 120 },
    { id: "tag_gold", cat: "TAG_STYLE", title: "Золота рамка", price: 140 },
    { id: "tag_rainbow", cat: "TAG_STYLE", title: "Райдужна рамка", price: 280 },
    { id: "none", cat: "PROFILE_BANNER", title: "Стандартний", price: 0 },
    { id: "banner_grid", cat: "PROFILE_BANNER", title: "Неон-сітка", price: 100 },
    { id: "banner_scanline", cat: "PROFILE_BANNER", title: "Сканлайн", price: 140 },
    { id: "banner_blizzard", cat: "PROFILE_BANNER", title: "Завірюха", price: 160 },
    { id: "banner_glitch", cat: "PROFILE_BANNER", title: "Глітч-градієнт", price: 180 },
    { id: "banner_cyber", cat: "PROFILE_BANNER", title: "Кібер-хвиля", price: 220 },
    { id: "banner_aurora", cat: "PROFILE_BANNER", title: "Північне сяйво", price: 240 },
    { id: "banner_custom", cat: "PROFILE_BANNER", title: "Свій банер із фото (3:1)", price: 600 },
    { id: "win_sound_slot", cat: "WIN_SOUND", title: "Особистий звук перемоги", price: 300 },
  ];

  function styledNameHtml(nick, nickStyle, customTag, tagStyle) {
    const nCls = nickStyle && nickStyle !== "none" ? `nick-${nickStyle}` : "";
    const tag = (customTag || "").trim().slice(0, 12);
    const tHtml = tag && tagStyle && tagStyle !== "none"
      ? `<span class="tag-pill tag-${escapeHtml(tagStyle)}">${escapeHtml(tag)}</span>`
      : "";
    return `<span class="${escapeHtml(nCls)}">${escapeHtml(nick || "Гравець")}</span>${tHtml}`;
  }

  function applyFrameClass(el, frameId) {
    if (!el) return;
    el.classList.remove(
      "frame-frame_neon", "frame-frame_gold", "frame-frame_fire_ice", "frame-frame_rainbow",
      "frame-frame_double_lambda", "frame-frame_radar", "frame-frame_glitch", "frame-frame_electric",
      "frame-frame_ice_crystal", "frame-frame_garland"
    );
    if (frameId && frameId !== "none") el.classList.add(`frame-${frameId}`);
  }

  function renderTopAvatar() {
    const el = $("topAvatarBadge");
    if (!el) return;
    applyFrameClass(el, state.avatarFrame);
    if (state.avatarUrl && state.avatarUrl.startsWith("http")) {
      el.innerHTML = `<img src="${escapeHtml(state.avatarUrl)}" alt="" style="width:22px;height:22px;border-radius:50%;object-fit:cover;display:block;" />`;
    } else if (state.avatarUrl) {
      el.textContent = state.avatarUrl;
    } else {
      el.textContent = (state.playerName || "Λ").slice(0, 1).toUpperCase();
    }
  }

  async function syncWebUserProfile() {
    if (!supabaseClient || !state.playerName) return;
    try {
      const { data: existing } = await supabaseClient
        .from("app_users")
        .select("*")
        .eq("id", state.playerId)
        .maybeSingle();

      // If Admin deleted this device from app_users -> force re-registration & approval!
      if (!existing && localStorage.getItem("lsvm_synced_once") === "1") {
        const freshId = "web_" + Math.random().toString(36).slice(2, 12);
        state.playerId = freshId;
        state.playerName = "";
        state.canSecondHand = false;
        state.canNotes = false;
        state.canCreateNotes = false;
        state.canPickNoteGroup = false;
        state.groups = ["Усім"];
        localStorage.setItem("lsvm_device_id", freshId);
        localStorage.removeItem("lsvm_nickname");
        localStorage.removeItem("lsvm_pin");
        localStorage.removeItem("lsvm_synced_once");
        localStorage.setItem("lsvm_can_sh", "0");
        localStorage.setItem("lsvm_can_notes", "0");
        applyAccessUi();
        $("pendingApprovalModal").classList.add("hidden");
        $("nickModal").classList.remove("hidden");
        return;
      }

      const nowIso = new Date().toISOString();
      let userRow = existing;
      if (!userRow) {
        userRow = {
          id: state.playerId,
          nickname: state.playerName,
          pin_code: localStorage.getItem("lsvm_pin") || "",
          device_model: detectWebDeviceModel(),
          is_approved: false,
          is_blocked: false,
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
      localStorage.setItem("lsvm_synced_once", "1");

      const isApproved = userRow.is_approved !== false;
      const isBlocked = Boolean(userRow.is_blocked);
      if (!isApproved || isBlocked) {
        $("pendingApprovalTitle").textContent = isBlocked ? "Доступ заблоковано" : "Очікуємо підтвердження адміна";
        $("pendingApprovalSub").textContent = `Нік: ${state.playerName}`;
        $("pendingApprovalModal").classList.remove("hidden");
        return;
      }
      $("pendingApprovalModal").classList.add("hidden");

      const myGroupNames = Array.isArray(userRow.groups_json) ? userRow.groups_json : ["Усім"];
      const { data: allGroups } = await supabaseClient.from("app_groups").select("*");
      const matchedGroups = (allGroups || []).filter((g) => myGroupNames.includes(g.name));

      state.canSecondHand = Boolean(userRow.can_secondhand) || matchedGroups.some((g) => g.can_secondhand);
      state.coins = Number(userRow.coins || 0);
      state.ownedCosmetics = Array.isArray(userRow.owned_cosmetics_json) ? userRow.owned_cosmetics_json : [];
      state.avatarFrame = userRow.avatar_frame || "none";
      state.nickStyle = userRow.nick_style || "none";
      state.customTag = userRow.custom_tag || "";
      state.tagStyle = userRow.tag_style || "none";
      state.profileBanner = userRow.profile_banner || "none";
      state.bannerUrl = userRow.banner_url || "";
      state.winSoundUrl = userRow.win_sound_url || "";
      localStorage.setItem("lsvm_coins", String(state.coins));
      localStorage.setItem("lsvm_owned_cosmetics", JSON.stringify(state.ownedCosmetics));
      localStorage.setItem("lsvm_avatar_frame", state.avatarFrame);
      localStorage.setItem("lsvm_nick_style", state.nickStyle);
      localStorage.setItem("lsvm_custom_tag", state.customTag);
      localStorage.setItem("lsvm_tag_style", state.tagStyle);
      localStorage.setItem("lsvm_profile_banner", state.profileBanner);
      localStorage.setItem("lsvm_banner_url", state.bannerUrl);
      localStorage.setItem("lsvm_win_sound_url", state.winSoundUrl);
      renderTopAvatar();
      state.canNotes = Boolean(userRow.can_notes) || matchedGroups.some((g) => g.can_notes);
      state.canCreateNotes = matchedGroups.some((g) => g.can_create_notes);
      state.canPickNoteGroup = matchedGroups.some((g) => g.can_pick_note_group);
      state.groups = myGroupNames;

      if (userRow.avatar_url) {
        state.avatarUrl = userRow.avatar_url;
        localStorage.setItem("lsvm_avatar", userRow.avatar_url);
      }
      renderTopAvatar();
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
      const nowMs = Date.now();
      state.sharedNotes = (data || []).filter((n) => {
        if (n.expires_at && new Date(n.expires_at).getTime() < nowMs) return false;
        const g = n.visibility_group || "Усім";
        return g === "Усім" || state.groups.includes(g);
      });
      renderSharedNotes();
    } catch (_) {}
  }

  function formatVoteDisplay(arr) {
    if (!Array.isArray(arr)) return "0";
    const ov = arr.find((x) => typeof x === "string" && x.startsWith("__disp__:"));
    return ov ? ov.slice(9) : String(arr.length);
  }

  function renderSharedNotes() {
    const toggleBtn = $("btnToggleNotesMap");
    if (toggleBtn && state.notesMapMode) {
      toggleBtn.textContent = `☰ Всі (${state.sharedNotes.length})`;
    }
    const box = $("notesListContainer");
    if (!box) return;
    box.innerHTML = "";
    if (!state.sharedNotes.length) {
      box.innerHTML = `<p class="muted">Поки немає нотаток</p>`;
    } else {
      state.sharedNotes.forEach((n) => {
        const card = document.createElement("div");
        card.className = "store-card";
        const hasLoc = n.latitude != null && n.longitude != null;
        const isWish = (n.note_kind || "NOTE").toUpperCase() === "WISH";
        if (isWish) {
          card.style.borderColor = "rgba(245, 158, 11, 0.55)";
          card.style.background = "linear-gradient(135deg, var(--surface), rgba(245, 158, 11, 0.14))";
        }
        const author = n.created_by ? `від ${escapeHtml(n.created_by)}` : "";
        const likesArr = Array.isArray(n.likes_json) ? n.likes_json : [];
        const dislikesArr = Array.isArray(n.dislikes_json) ? n.dislikes_json : [];
        const votesHtml = (likesArr.length || dislikesArr.length)
          ? `<span class="author-tag" style="margin-left:8px;">👍 ${escapeHtml(formatVoteDisplay(likesArr))} &nbsp;👎 ${escapeHtml(formatVoteDisplay(dislikesArr))}</span>`
          : "";
        const thumb = n.photo_url
          ? `<img src="${escapeHtml(n.photo_url)}" alt="" style="width:52px;height:52px;object-fit:cover;border-radius:10px;flex-shrink:0;" />`
          : "";
        card.innerHTML = `
          <div class="row" style="align-items:center;gap:10px;">
            ${thumb}
            <div style="flex:1;min-width:0;">
              <div class="row-between">
                <strong class="title-md">${isWish ? "✨ " : (hasLoc ? "📍 " : "")}${escapeHtml(n.title)}</strong>
                <span class="badge badge-muted">${isWish ? "ІДЕЯ" : escapeHtml(n.visibility_group || "Усім")}</span>
              </div>
              ${n.body ? `<p class="muted">${escapeHtml(n.body)}</p>` : ""}
              <div>${author ? `<span class="author-tag">${author}</span>` : ""}${votesHtml}</div>
            </div>
          </div>
        `;
        card.addEventListener("click", () => openNoteDetail(n));
        box.appendChild(card);
      });
    }
    if (state.notesMap && state.notesMapReady) {
      const src = state.notesMap.getSource("notes-pins");
      if (src) src.setData(buildNotesGeoJson());
    }
  }

  function buildNotesGeoJson() {
    return {
      type: "FeatureCollection",
      features: state.sharedNotes
        .filter((n) => n.latitude != null && n.longitude != null)
        .map((n) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [Number(n.longitude), Number(n.latitude)] },
          properties: {
            id: n.id,
            title: n.title,
            color: (n.marker_color && n.marker_color.startsWith("#")) ? n.marker_color : "#E05263",
          },
        })),
    };
  }

  function addNotesPinLayer(map) {
    if (!map.getSource("notes-pins")) {
      map.addSource("notes-pins", { type: "geojson", data: buildNotesGeoJson() });
    }
    if (!map.getLayer("notes-pins-layer")) {
      map.addLayer({
        id: "notes-pins-layer",
        type: "circle",
        source: "notes-pins",
        paint: {
          "circle-radius": 9.5,
          "circle-color": ["coalesce", ["get", "color"], "#E05263"],
          "circle-stroke-color": "#FFFFFF",
          "circle-stroke-width": 2.5,
        },
      });
    }
  }

  function currentNotesMapStyle() {
    if (state.notesSatellite) return ESRI_SAT_STYLE;
    return isCurrentThemeDark()
      ? "https://tiles.openfreemap.org/styles/dark"
      : "https://tiles.openfreemap.org/styles/positron";
  }

  function ensureNotesMapInitialized() {
    if (state.notesMap || typeof window.maplibregl === "undefined") return;
    const map = new window.maplibregl.Map({
      container: "notesMap",
      center: [24.0297, 49.8397],
      zoom: 12.2,
      style: currentNotesMapStyle(),
    });
    map.on("style.load", () => {
      state.notesMapReady = true;
      addNotesPinLayer(map);
    });
    map.on("load", () => {
      state.notesMapReady = true;
      addNotesPinLayer(map);
      map.on("click", "notes-pins-layer", (e) => {
        if (state.pickingNotePin) return;
        const feat = e.features && e.features[0];
        if (!feat) return;
        const found = state.sharedNotes.find((n) => n.id === feat.properties.id);
        if (found) openNoteDetail(found);
      });
      map.on("click", (e) => {
        if (!state.pickingNotePin) return;
        state.draftNoteLat = e.lngLat.lat;
        state.draftNoteLng = e.lngLat.lng;
        state.pickingNotePin = false;
        $("notesPickBanner").classList.add("hidden");
        $("noteCoordsLabel").textContent = `📍 ${state.draftNoteLat.toFixed(5)}, ${state.draftNoteLng.toFixed(5)}`;
        $("noteCoordsLabel").classList.remove("hidden");
        $("noteEditorModal").classList.remove("hidden");
      });
    });
    state.notesMap = map;
  }

  function openNoteDetail(note) {
    state.selectedNoteId = note.id;
    $("noteDetailTitle").textContent = note.title;
    $("noteDetailGroup").textContent = note.visibility_group || "Усім";
    $("noteDetailAuthor").textContent = note.created_by ? `Автор: ${note.created_by}` : "";
    const photoEl = $("noteDetailPhoto");
    if (note.photo_url) {
      photoEl.src = note.photo_url;
      photoEl.classList.remove("hidden");
    } else {
      photoEl.classList.add("hidden");
    }
    $("noteDetailBody").textContent = note.body || "";
    const hasLoc = note.latitude != null && note.longitude != null;
    $("noteDetailCoords").classList.toggle("hidden", !hasLoc);
    if (hasLoc) {
      $("noteDetailCoords").textContent = `📍 ${Number(note.latitude).toFixed(5)}, ${Number(note.longitude).toFixed(5)}`;
    }
    $("noteDetailModal").classList.remove("hidden");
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
        } else if (target === "viewNotes" && state.notesMapMode) {
          ensureNotesMapInitialized();
          setTimeout(() => state.notesMap && state.notesMap.resize(), 120);
        } else if (target === "viewFun") {
          drawWebWheel();
        }
      });
    });
  }

  // =========================================================================
  // MODULE A: GUESS THE MUSIC (HUB + GUEST + WEB HOST + SOLO + PLAYLISTS)
  // =========================================================================
  const hostState = {
    role: "GUEST", // "GUEST" | "HOST" | "SOLO"
    tracks: [],
    playlists: [],
    selectedPlaylist: "Mix / Всі треки",
    mode: "MULTIPLE_CHOICE",
    totalRounds: 10,
    maxAttempts: 0,
    players: [],
    queue: [],
    activeTrack: null,
    roundIndex: 0,
    skipVoters: new Set(),
    previewCache: new Map(),
  };

  function showMusicPanel(panelId) {
    [
      "musicHubPanel",
      "musicJoinPanel",
      "musicPlaylistsPanel",
      "musicPlaylistDetailPanel",
      "musicYearPanel",
      "musicLobbyPanel",
      "musicPlayPanel",
      "musicRevealPanel",
    ].forEach((id) => {
      $(id).classList.toggle("hidden", id !== panelId);
    });
  }

  function stopHostAudio() {
    const audio = $("hostAudioPlayer");
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }

  async function fetchJsonWithRootFallback(filename) {
    for (const path of [`./data/${filename}`, `./${filename}`]) {
      try {
        const resp = await fetch(path);
        if (resp.ok) return await resp.json();
      } catch (_) {}
    }
    return null;
  }

  async function loadMusicLibrary() {
    try {
      const raw = await fetchJsonWithRootFallback("music_library.json");
      if (!raw) return;
      const list = Array.isArray(raw) ? raw : (raw.tracks || []);
      hostState.tracks = list;

      const catCounts = new Map();
      list.forEach((t) => {
        (t.categories || ["Mix / Всі треки"]).forEach((c) => {
          catCounts.set(c, (catCounts.get(c) || 0) + 1);
        });
      });
      hostState.playlists = [
        { name: "Mix / Всі треки", count: list.length },
        ...[...catCounts.entries()]
          .filter(([name]) => name !== "Mix / Всі треки")
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => ({ name, count })),
      ];

      $("musicPlaylistsCount").textContent = `Плейлисти (${hostState.playlists.length})`;

      const sel = $("hostPlaylistSelect");
      sel.innerHTML = "";
      hostState.playlists.forEach((pl) => {
        const opt = document.createElement("option");
        opt.value = pl.name;
        opt.textContent = `${pl.name} (${pl.count})`;
        sel.appendChild(opt);
      });
      renderPlaylistsGrid();
    } catch (_) {}
  }

  function renderPlaylistsGrid() {
    const grid = $("playlistsGrid");
    if (!grid) return;
    grid.innerHTML = "";
    hostState.playlists.forEach((pl, idx) => {
      const btn = document.createElement("button");
      btn.className = "tile-btn" + (idx === 0 ? " tile-accent" : "");
      btn.innerHTML = `<span class="tile-label">${escapeHtml(pl.name)}</span><span class="muted">${pl.count} тр.</span>`;
      btn.addEventListener("click", () => openPlaylistDetail(pl.name));
      grid.appendChild(btn);
    });
  }

  function openPlaylistDetail(name) {
    $("playlistDetailTitle").textContent = name;
    const listEl = $("playlistDetailList");
    listEl.innerHTML = "";
    const filtered = name === "Mix / Всі треки"
      ? hostState.tracks
      : hostState.tracks.filter((t) => (t.categories || []).includes(name));
    filtered.forEach((t) => {
      const row = document.createElement("div");
      row.className = "store-card";
      row.innerHTML = `<strong class="title-md">${escapeHtml(t.title)}</strong><span class="muted">${escapeHtml(t.artist)}</span>`;
      listEl.appendChild(row);
    });
    showMusicPanel("musicPlaylistDetailPanel");
  }

  function normalizeMusicStr(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, " ")
      .replace(/feat\.?|ft\.?|&/g, " ")
      .replace(/[^a-z0-9а-яіїєґ\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function matchesPartialMusic(inputNorm, targetNorm) {
    if (!inputNorm || !targetNorm) return false;
    if (inputNorm === targetNorm) return true;
    if (inputNorm.length >= 4 && (targetNorm.includes(inputNorm) || inputNorm.includes(targetNorm))) {
      const stop = new Set(["the", "and", "for", "you", "your", "with", "from", "that", "this", "are", "was", "have"]);
      const words = inputNorm.split(" ").filter((w) => w.length >= 2 && !stop.has(w));
      if (inputNorm.length >= 7 && words.length >= 2 && targetNorm.includes(inputNorm)) return true;
      if (inputNorm.length >= Math.max(4, targetNorm.length * 0.55) && targetNorm.includes(inputNorm)) return true;
    }
    return false;
  }

  function evaluateHostFuzzyGuess(rawInput, track) {
    const norm = normalizeMusicStr(rawInput);
    if (!norm) return { artistMatched: false, titleMatched: false, pts: 0 };
    const tNorm = normalizeMusicStr(track.title);
    const aNorm = normalizeMusicStr(track.artist);
    const hitTitle = matchesPartialMusic(norm, tNorm) || (norm.includes(tNorm) && tNorm.length >= 3);
    const hitArtist = matchesPartialMusic(norm, aNorm) || (norm.includes(aNorm) && aNorm.length >= 3);
    const pts = hitTitle && hitArtist ? 100 : hitTitle ? 75 : hitArtist ? 45 : 0;
    return { artistMatched: hitArtist, titleMatched: hitTitle, pts };
  }

  async function resolveItunesPreview(track) {
    const key = `${track.artist}::${track.title}`;
    if (hostState.previewCache.has(key)) return hostState.previewCache.get(key);
    try {
      const q = encodeURIComponent(`${track.artist} ${track.title}`);
      const resp = await fetch(`https://itunes.apple.com/search?term=${q}&media=music&limit=3`);
      if (resp.ok) {
        const data = await resp.json();
        const hit = (data.results || []).find((r) => r.previewUrl);
        if (hit) {
          const info = { previewUrl: hit.previewUrl, artworkUrl: hit.artworkUrl100 || "" };
          hostState.previewCache.set(key, info);
          return info;
        }
      }
    } catch (_) {}
    return { previewUrl: "", artworkUrl: "" };
  }

  function broadcastHostLobbyState() {
    if (hostState.role !== "HOST") return;
    sendMusicPacket("LOBBY_STATE", {
      roomCode: state.roomCode,
      playlistName: hostState.selectedPlaylist,
      mode: hostState.mode,
      totalRounds: hostState.totalRounds,
      maxAttempts: hostState.maxAttempts,
      players: hostState.players,
    });
  }

  function renderHostLobbyUi() {
    renderPlayersList($("lobbyPlayersList"), hostState.players, true);
  }

  async function openHostOrSoloLobby(isSolo) {
    if (!isSolo && !supabaseClient) {
      showToast("Supabase не налаштовано для онлайн-хосту");
      return;
    }
    state.musicNick = $("playerNameInput").value.trim() || state.musicNick || "Хост";
    localStorage.setItem("lsvm_music_nick", state.musicNick);
    await disconnectMusic(true);

    hostState.role = isSolo ? "SOLO" : "HOST";
    hostState.players = [
      {
        playerId: state.playerId,
        playerName: state.musicNick,
        totalScore: 0,
        lastRoundScore: 0,
        hasAnsweredCurrentRound: false,
        isHost: true,
      },
    ];

    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = isSolo
      ? "SOLO"
      : Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    state.roomCode = code;

    $("lobbyCodeLabel").textContent = isSolo ? "РЕЖИМ" : "КОД КІМНАТИ";
    $("lobbyRoomCode").textContent = code;
    $("guestLobbyMeta").classList.add("hidden");
    $("guestWaitHint").classList.add("hidden");
    $("hostLobbyControls").classList.remove("hidden");
    $("btnHostClearScores").classList.remove("hidden");
    renderHostLobbyUi();
    showMusicPanel("musicLobbyPanel");

    if (!isSolo && supabaseClient) {
      state.transport = "supabase";
      const channel = supabaseClient.channel(`room:${code}`, {
        config: { broadcast: { self: false } },
      });
      ["PLAYER_JOIN", "PLAYER_GUESS", "VOTE_SKIP"].forEach((evt) => {
        channel.on("broadcast", { event: evt }, ({ payload }) => {
          const raw = payload && payload.payloadJson ? payload.payloadJson : JSON.stringify(payload);
          let parsed = null;
          try {
            parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          } catch (_) {
            return;
          }
          if (evt === "PLAYER_JOIN") {
            const existing = hostState.players.find((p) => p.playerId === parsed.playerId);
            if (existing) {
              existing.playerName = parsed.playerName || existing.playerName;
            } else {
              hostState.players.push({
                playerId: parsed.playerId,
                playerName: parsed.playerName || "Гравець",
                totalScore: 0,
                lastRoundScore: 0,
                hasAnsweredCurrentRound: false,
                isHost: false,
              });
            }
            renderHostLobbyUi();
            broadcastHostLobbyState();
          } else if (evt === "PLAYER_GUESS") {
            handleHostGuess(parsed);
          } else if (evt === "VOTE_SKIP") {
            handleHostVoteSkip(parsed.playerId);
          }
        });
      });
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          broadcastHostLobbyState();
          showToast(`Кімната ${code} відкрита!`);
        }
      });
      state.realtimeChannel = channel;
    }
  }

  async function startHostMatch() {
    hostState.selectedPlaylist = $("hostPlaylistSelect").value || "Mix / Всі треки";
    hostState.totalRounds = Math.min(50, Math.max(1, Number($("hostRoundsInput").value) || 10));
    hostState.maxAttempts = Math.min(20, Math.max(0, Number($("hostAttemptsInput").value) || 0));

    const pool = hostState.selectedPlaylist === "Mix / Всі треки"
      ? [...hostState.tracks]
      : hostState.tracks.filter((t) => (t.categories || []).includes(hostState.selectedPlaylist));

    if (!pool.length) {
      showToast("Плейлист порожній");
      return;
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    hostState.queue = pool.slice(0, hostState.totalRounds);
    hostState.totalRounds = hostState.queue.length;
    hostState.roundIndex = 0;

    // Unlock audio element on user click for iOS Safari
    const audio = $("hostAudioPlayer");
    if (audio) {
      try {
        audio.play().catch(() => {});
        audio.pause();
      } catch (_) {}
    }

    await startNextHostRound();
  }

  async function startNextHostRound() {
    if (hostState.roundIndex >= hostState.queue.length) {
      showMusicPanel("musicLobbyPanel");
      return;
    }
    stopHostAudio();
    const track = hostState.queue[hostState.roundIndex];
    hostState.roundIndex += 1;
    hostState.activeTrack = track;
    hostState.skipVoters = new Set();
    hostState.players.forEach((p) => {
      p.hasAnsweredCurrentRound = false;
      p.lastRoundScore = 0;
      p.guessedArtist = false;
      p.guessedTitle = false;
      p.revealedArtistName = null;
      p.revealedTitleName = null;
      p.revealedArtworkUrl = null;
    });

    showToast("Завантаження треку…");
    const media = await resolveItunesPreview(track);
    hostState.activeTrack._artworkUrl = media.artworkUrl;

    const options = [];
    if (hostState.mode === "MULTIPLE_CHOICE") {
      const correctLabel = `${track.artist} — ${track.title}`;
      options.push(correctLabel);
      const others = hostState.tracks.filter((t) => `${t.artist} — ${t.title}` !== correctLabel);
      while (options.length < 4 && others.length > 0) {
        const idx = Math.floor(Math.random() * others.length);
        const pick = others.splice(idx, 1)[0];
        const lbl = `${pick.artist} — ${pick.title}`;
        if (!options.includes(lbl)) options.push(lbl);
      }
      options.sort(() => Math.random() - 0.5);
    }

    const startPayload = {
      roundIndex: hostState.roundIndex,
      totalRounds: hostState.totalRounds,
      mode: hostState.mode,
      durationSec: 30,
      maxAttempts: hostState.maxAttempts,
      options,
    };

    if (hostState.role === "HOST") {
      sendMusicPacket("ROUND_START", startPayload);
    }

    // Play audio on Host/Solo device
    const audio = $("hostAudioPlayer");
    if (audio && media.previewUrl) {
      audio.src = media.previewUrl;
      audio.play().catch(() => showToast("Натисни екран для звуку (iOS)"));
    } else if (!media.previewUrl) {
      showToast("Прев'ю не знайдено — можна скіпнути");
    }

    handleMusicPacket("ROUND_START", startPayload);
    $("playRoleHint").textContent = hostState.role === "SOLO" ? "Соло-режим" : "Звук грає на твоєму пристрої (Хост)";
    broadcastHostRoundUpdate();
  }

  function broadcastHostRoundUpdate() {
    const req = Math.floor(hostState.players.length / 2) + 1;
    const payload = {
      roundIndex: hostState.roundIndex,
      leaderboard: hostState.players,
      skipVotesCount: hostState.skipVoters.size,
      skipVotesRequired: req,
    };
    if (hostState.role === "HOST") {
      sendMusicPacket("ROUND_UPDATE", payload);
    }
    handleMusicPacket("ROUND_UPDATE", payload);
  }

  function handleHostGuess(guess) {
    if (!hostState.activeTrack) return;
    const p = hostState.players.find((x) => x.playerId === guess.playerId);
    if (!p || p.hasAnsweredCurrentRound) return;

    let pts = 0;
    const correctLabel = `${hostState.activeTrack.artist} — ${hostState.activeTrack.title}`;
    if (hostState.mode === "MULTIPLE_CHOICE") {
      if (guess.choiceText === correctLabel) {
        const speedBonus = Math.round(Math.max(0, 30 - (guess.elapsedSec || 0)) * 2);
        pts = 100 + speedBonus;
        p.guessedArtist = true;
        p.guessedTitle = true;
      }
      p.hasAnsweredCurrentRound = true;
    } else {
      const combined = guess.artistInput || guess.titleInput || "";
      const res = evaluateHostFuzzyGuess(combined, hostState.activeTrack);
      const newArtist = res.artistMatched && !p.guessedArtist;
      const newTitle = res.titleMatched && !p.guessedTitle;
      if (newArtist) p.guessedArtist = true;
      if (newTitle) p.guessedTitle = true;
      if (newArtist && newTitle) {
        pts = 100 + Math.round(Math.max(0, 30 - (guess.elapsedSec || 0)));
      } else if (newArtist || newTitle) {
        pts = 55 + Math.round(Math.max(0, 30 - (guess.elapsedSec || 0)) * 0.5);
      }
      if (p.guessedArtist && p.guessedTitle) {
        p.hasAnsweredCurrentRound = true;
      } else if (hostState.maxAttempts > 0 && guess.finalAttempt) {
        p.hasAnsweredCurrentRound = true;
      }
    }

    if (p.guessedArtist) p.revealedArtistName = hostState.activeTrack.artist;
    if (p.guessedTitle) p.revealedTitleName = hostState.activeTrack.title;
    if (p.guessedArtist || p.guessedTitle) p.revealedArtworkUrl = hostState.activeTrack._artworkUrl || "";

    if (pts > 0) {
      p.lastRoundScore = (p.lastRoundScore || 0) + pts;
      p.totalScore = (p.totalScore || 0) + pts;
    }

    broadcastHostRoundUpdate();

    if (hostState.players.every((x) => x.hasAnsweredCurrentRound)) {
      finishHostRound();
    }
  }

  function handleHostVoteSkip(voterId) {
    if (!hostState.activeTrack) return;
    hostState.skipVoters.add(voterId);
    const req = Math.floor(hostState.players.length / 2) + 1;
    broadcastHostRoundUpdate();
    if (hostState.skipVoters.size >= req) {
      finishHostRound();
    }
  }

  function finishHostRound() {
    if (!hostState.activeTrack) return;
    stopHostAudio();
    clearInterval(state.roundTimerId);
    const track = hostState.activeTrack;
    hostState.activeTrack = null;
    const isMatchFinished = hostState.roundIndex >= hostState.totalRounds;
    const endPayload = {
      roundIndex: hostState.roundIndex,
      correctTitle: track.title,
      correctArtist: track.artist,
      artworkUrl: track._artworkUrl || "",
      leaderboard: hostState.players,
      isMatchFinished,
    };
    if (hostState.role === "HOST") {
      sendMusicPacket("ROUND_END", endPayload);
    }
    handleMusicPacket("ROUND_END", endPayload);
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

  async function disconnectMusic(silent = false) {
    clearInterval(state.roundTimerId);
    stopHostAudio();
    hostState.activeTrack = null;
    hostState.role = "GUEST";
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
    if (!silent) showMusicPanel("musicHubPanel");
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
    state.musicNick = $("playerNameInput").value.trim() || state.musicNick || "iPhone Гравець";
    localStorage.setItem("lsvm_music_nick", state.musicNick);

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
        $("lobbyCodeLabel").textContent = "КІМНАТА";
        $("lobbyRoomCode").textContent = code;
        $("guestLobbyMeta").classList.remove("hidden");
        $("guestWaitHint").classList.remove("hidden");
        $("hostLobbyControls").classList.add("hidden");
        $("btnHostClearScores").classList.add("hidden");
        showMusicPanel("musicLobbyPanel");
        sendMusicPacket("PLAYER_JOIN", {
          playerId: state.playerId,
          playerName: state.musicNick,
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
    state.musicNick = $("playerNameInput").value.trim() || state.musicNick || "iPhone Гравець";
    localStorage.setItem("lsvm_music_nick", state.musicNick);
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
        playerName: state.musicNick,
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
      $("playLiveGuessCard").classList.add("hidden");
      $("playLiveArtwork").classList.add("hidden");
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
      if (me) {
        if (me.guessedArtist || me.guessedTitle) {
          $("playLiveGuessCard").classList.remove("hidden");
          const art = $("playLiveArtwork");
          if (me.revealedArtworkUrl) {
            art.src = me.revealedArtworkUrl;
            art.classList.remove("hidden");
          } else {
            art.classList.add("hidden");
          }
          $("playLiveArtist").textContent = me.guessedArtist
            ? `✓ Виконавець: ${me.revealedArtistName || ""}`
            : "○ Виконавець: ?";
          $("playLiveArtist").style.color = me.guessedArtist ? "var(--success)" : "var(--muted)";
          $("playLiveTitle").textContent = me.guessedTitle
            ? `✓ Назва: ${me.revealedTitleName || ""}`
            : "○ Назва: ?";
          $("playLiveTitle").style.color = me.guessedTitle ? "var(--success)" : "var(--muted)";
        }
        if (me.hasAnsweredCurrentRound) {
          state.hasSubmitted = true;
          $("guessArtistInput").disabled = true;
          $("btnSubmitFreeText").disabled = true;
          const fb = $("playFeedback");
          fb.textContent = me.lastRoundScore > 0 ? `Зараховано! +${me.lastRoundScore} б.` : "Мимо (0 б.)";
          fb.classList.remove("hidden");
        }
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
      const isHostOrSolo = hostState.role === "HOST" || hostState.role === "SOLO";
      $("btnHostNextRound").classList.toggle("hidden", !isHostOrSolo || Boolean(data.isMatchFinished));
      $("btnHostBackLobby").classList.toggle("hidden", !isHostOrSolo || !data.isMatchFinished);
      $("btnRevealLeave").classList.toggle("hidden", isHostOrSolo || !data.isMatchFinished);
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
      if (left <= 0) {
        clearInterval(state.roundTimerId);
        if (hostState.role === "HOST" || hostState.role === "SOLO") {
          finishHostRound();
        }
      }
    }, 1000);
  }

  function submitChoiceGuess(choiceText) {
    if (state.hasSubmitted) return;
    state.hasSubmitted = true;
    const elapsedSec = Math.min(30, Math.max(0, (Date.now() - state.roundStartMs) / 1000));
    document.querySelectorAll("#playChoiceBox .choice-btn").forEach((b) => (b.disabled = true));

    const payload = {
      playerId: state.playerId,
      playerName: state.musicNick,
      roundIndex: state.currentRoundIndex,
      choiceText,
      artistInput: "",
      titleInput: "",
      elapsedSec,
    };
    if (hostState.role === "HOST" || hostState.role === "SOLO") {
      handleHostGuess(payload);
    } else {
      sendMusicPacket("PLAYER_GUESS", payload);
      const fb = $("playFeedback");
      fb.textContent = "Відповідь надіслано…";
      fb.classList.remove("hidden");
    }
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
    const payload = {
      playerId: state.playerId,
      playerName: state.musicNick,
      roundIndex: state.currentRoundIndex,
      choiceText: "",
      artistInput: combined,
      titleInput: combined,
      elapsedSec,
      finalAttempt: reachedLimit,
    };
    if (hostState.role === "HOST" || hostState.role === "SOLO") {
      handleHostGuess(payload);
    } else {
      sendMusicPacket("PLAYER_GUESS", payload);
      const fb = $("playFeedback");
      fb.textContent = "Перевіряємо…";
      fb.classList.remove("hidden");
    }
  }

  // =========================================================================
  // MODULE C: SECOND-HAND MAP & HUMANA 35-DAY CYCLE
  // =========================================================================
  async function loadSecondHandData() {
    // 1. Load offline seed first so UI is never empty
    try {
      const seed = await fetchJsonWithRootFallback("seed_secondhands.json");
      if (seed) {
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

  function isCurrentThemeDark() {
    if (webThemeMode === "dark") return true;
    if (webThemeMode === "light") return false;
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    const m = /hsl\([^,]+,\s*[^,]+,\s*(\d+)%/i.exec(bg);
    return m ? Number(m[1]) < 40 : false;
  }

  function currentMapStyle() {
    if (state.isSatellite) return ESRI_SAT_STYLE;
    return isCurrentThemeDark()
      ? "https://tiles.openfreemap.org/styles/dark"
      : "https://tiles.openfreemap.org/styles/positron";
  }

  function getFilteredStores() {
    const today = todayKyivIso();
    return state.stores
      .map((s) => {
        const cycleDays = Math.max(1, Number(s.cycle_days) || 7);
        const daysSince = Math.max(0, daysBetweenIso(s.last_restock_date, today));
        const dayInCycle = daysSince % cycleDays;
        return {
          ...s,
          openStatus: evaluateStoreOpen(s.schedule_json),
          daysSinceRestock: daysSince,
          isRestockSoon: dayInCycle <= 1 || dayInCycle >= cycleDays - 1,
          isLastDays: dayInCycle >= cycleDays - 2,
        };
      })
      .filter((s) => {
        if (state.onlyHumana && s.chain_type !== "HUMANA") return false;
        if (state.filterRestock && !s.isRestockSoon) return false;
        if (state.filterLastDays && !s.isLastDays) return false;
        return true;
      })
      .sort((a, b) => a.daysSinceRestock - b.daysSinceRestock || a.name.localeCompare(b.name));
  }

  function renderSecondHandUi() {
    const filtered = getFilteredStores();
    const badge = $("storeCountBadge");
    if (badge) badge.textContent = `${filtered.length} точок`;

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

      card.innerHTML = `
        <div class="row-between">
          <strong class="title-md">${escapeHtml(store.name)}</strong>
          <span class="badge" style="background:${meta.color}28;color:${meta.color}">${meta.label}</span>
        </div>
        ${store.address ? `<p class="muted">${escapeHtml(store.address)}</p>` : ""}
        <div class="row-between" style="font-size:12px;">
          <strong style="color:${statusClass}">${escapeHtml(store.openStatus.badgeText)}</strong>
          <span class="muted">Завоз: ${store.daysSinceRestock} дн.</span>
        </div>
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
      style: currentMapStyle(),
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

    $("detailRestock").textContent = `${store.last_restock_date} (${store.daysSinceRestock} дн.)`;
    $("detailCycle").textContent = `${store.cycle_days || 7} дн.`;
    $("detailNotes").textContent = store.notes || "";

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

  async function deleteSelectedStore() {
    const id = state.selectedStoreId;
    if (!id) return;
    state.stores = state.stores.filter((s) => s.id !== id);
    $("storeDetailModal").classList.add("hidden");
    renderSecondHandUi();
    if (supabaseClient) {
      await supabaseClient.from("second_hand_stores").delete().eq("id", id);
    }
    showToast("Точку видалено");
  }

  async function quickUpdateStore(newRestockIso) {
    const store = state.stores.find((s) => s.id === state.selectedStoreId);
    if (!store) return;
    const updated = {
      ...store,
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

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Wire Event Listeners ---
  function bindEvents() {
    $("btnMusicGoJoin").addEventListener("click", () => showMusicPanel("musicJoinPanel"));
    $("btnJoinBack").addEventListener("click", () => showMusicPanel("musicHubPanel"));
    $("btnMusicGoHost").addEventListener("click", () => openHostOrSoloLobby(false));
    $("btnMusicGoSolo").addEventListener("click", () => openHostOrSoloLobby(true));
    $("btnMusicGoPlaylists").addEventListener("click", () => showMusicPanel("musicPlaylistsPanel"));
    $("btnPlaylistsBack").addEventListener("click", () => showMusicPanel("musicHubPanel"));
    $("btnPlaylistDetailBack").addEventListener("click", () => showMusicPanel("musicPlaylistsPanel"));

    $("btnHostModeChoice").addEventListener("click", () => {
      hostState.mode = "MULTIPLE_CHOICE";
      $("btnHostModeChoice").classList.add("active");
      $("btnHostModeText").classList.remove("active");
      broadcastHostLobbyState();
    });
    $("btnHostModeText").addEventListener("click", () => {
      hostState.mode = "FREE_TEXT";
      $("btnHostModeText").classList.add("active");
      $("btnHostModeChoice").classList.remove("active");
      broadcastHostLobbyState();
    });
    $("hostPlaylistSelect").addEventListener("change", () => {
      hostState.selectedPlaylist = $("hostPlaylistSelect").value;
      broadcastHostLobbyState();
    });
    $("btnHostStartMatch").addEventListener("click", startHostMatch);
    $("btnHostNextRound").addEventListener("click", startNextHostRound);
    $("btnHostBackLobby").addEventListener("click", () => {
      renderHostLobbyUi();
      showMusicPanel("musicLobbyPanel");
      broadcastHostLobbyState();
    });
    $("btnHostClearScores").addEventListener("click", () => {
      hostState.players.forEach((p) => {
        p.totalScore = 0;
        p.lastRoundScore = 0;
      });
      renderHostLobbyUi();
      broadcastHostLobbyState();
    });

    $("btnJoinSupabase").addEventListener("click", joinSupabaseMusicRoom);
    $("btnJoinLan").addEventListener("click", joinLanMusicRoom);
    $("btnLeaveRoom").addEventListener("click", () => disconnectMusic(false));
    $("btnRevealLeave").addEventListener("click", () => disconnectMusic(false));
    $("btnSubmitFreeText").addEventListener("click", submitFreeTextGuess);
    $("btnVoteSkip").addEventListener("click", () => {
      if (state.hasVotedSkip) return;
      state.hasVotedSkip = true;
      $("btnVoteSkip").disabled = true;
      if (hostState.role === "HOST" || hostState.role === "SOLO") {
        handleHostVoteSkip(state.playerId);
      } else {
        sendMusicPacket("VOTE_SKIP", {
          playerId: state.playerId,
          roundIndex: state.currentRoundIndex,
        });
      }
    });
    $("btnSyncStores").addEventListener("click", () => syncSecondHandsFromSupabase(false));

    // Second-Hand 2x2 tile filters
    $("tileRestock").addEventListener("click", (e) => {
      state.filterRestock = !state.filterRestock;
      e.currentTarget.classList.toggle("active", state.filterRestock);
      renderSecondHandUi();
    });
    $("tileLastDays").addEventListener("click", (e) => {
      state.filterLastDays = !state.filterLastDays;
      e.currentTarget.classList.toggle("active", state.filterLastDays);
      renderSecondHandUi();
    });
    $("tileHumana").addEventListener("click", (e) => {
      state.onlyHumana = !state.onlyHumana;
      e.currentTarget.classList.toggle("active", state.onlyHumana);
      renderSecondHandUi();
    });

    $("btnToggleSatellite").addEventListener("click", (e) => {
      state.isSatellite = !state.isSatellite;
      e.currentTarget.classList.toggle("active", state.isSatellite);
      if (state.map) {
        state.map.setStyle(currentMapStyle());
      }
    });

    let draftProfilePhoto = null;
    let draftProfileAvatar = "";
    let cropImg = null;
    let cropZoom = 1;
    let cropOffX = 0;
    let cropOffY = 0;
    let cropDragging = false;
    let cropLastX = 0;
    let cropLastY = 0;

    renderTopAvatar();

    function drawCropCanvas() {
      const cvs = $("profileCropCanvas");
      if (!cvs || !cropImg) return;
      const ctx = cvs.getContext("2d");
      const size = cvs.width;
      ctx.clearRect(0, 0, size, size);
      const baseScale = Math.max(size / cropImg.width, size / cropImg.height);
      const s = baseScale * cropZoom;
      const drawW = cropImg.width * s;
      const drawH = cropImg.height * s;
      const dx = (size - drawW) / 2 + cropOffX;
      const dy = (size - drawH) / 2 + cropOffY;
      ctx.drawImage(cropImg, dx, dy, drawW, drawH);
    }

    function exportCroppedAvatarBlob() {
      return new Promise((resolve) => {
        const cvs = $("profileCropCanvas");
        if (!cvs || !cropImg) return resolve(null);
        const out = document.createElement("canvas");
        out.width = 256;
        out.height = 256;
        const ctx = out.getContext("2d");
        const ratio = 256 / cvs.width;
        const baseScale = Math.max(cvs.width / cropImg.width, cvs.height / cropImg.height);
        const s = baseScale * cropZoom * ratio;
        const drawW = cropImg.width * s;
        const drawH = cropImg.height * s;
        const dx = (256 - drawW) / 2 + cropOffX * ratio;
        const dy = (256 - drawH) / 2 + cropOffY * ratio;
        ctx.drawImage(cropImg, dx, dy, drawW, drawH);
        out.toBlob((blob) => resolve(blob), "image/jpeg", 0.82);
      });
    }

    const cropCvs = $("profileCropCanvas");
    if (cropCvs) {
      cropCvs.addEventListener("pointerdown", (e) => {
        cropDragging = true;
        cropLastX = e.clientX;
        cropLastY = e.clientY;
        cropCvs.setPointerCapture(e.pointerId);
      });
      cropCvs.addEventListener("pointermove", (e) => {
        if (!cropDragging) return;
        cropOffX += e.clientX - cropLastX;
        cropOffY += e.clientY - cropLastY;
        cropLastX = e.clientX;
        cropLastY = e.clientY;
        drawCropCanvas();
      });
      cropCvs.addEventListener("pointerup", () => { cropDragging = false; });
      cropCvs.addEventListener("pointercancel", () => { cropDragging = false; });
    }
    if ($("profileCropZoom")) {
      $("profileCropZoom").addEventListener("input", (e) => {
        cropZoom = parseFloat(e.target.value) || 1;
        drawCropCanvas();
      });
    }

    function renderProfilePreview() {
      const box = $("profileAvatarPreview");
      if (box) {
        applyFrameClass(box, state.avatarFrame);
        if (draftProfileAvatar && draftProfileAvatar.startsWith("http")) {
          box.innerHTML = `<img src="${escapeHtml(draftProfileAvatar)}" alt="" />`;
        } else if (draftProfileAvatar) {
          box.textContent = draftProfileAvatar;
        } else {
          box.textContent = ($("profileNickInput").value || state.playerName || "Λ").slice(0, 1).toUpperCase();
        }
      }
      if ($("profileStyledName")) {
        $("profileStyledName").innerHTML = styledNameHtml(
          $("profileNickInput").value || state.playerName || "Гравець",
          state.nickStyle,
          state.customTag,
          state.tagStyle
        );
      }
      if ($("profileCoinsPill")) {
        $("profileCoinsPill").textContent = `🪙 ${state.coins} коїнів`;
      }
    }

    $("btnOpenWebProfile").addEventListener("click", () => {
      draftProfilePhoto = null;
      cropImg = null;
      cropZoom = 1;
      cropOffX = 0;
      cropOffY = 0;
      if ($("profileCropBox")) $("profileCropBox").classList.add("hidden");
      if ($("profileCropZoom")) $("profileCropZoom").value = "1";
      draftProfileAvatar = state.avatarUrl || "";
      $("profileNickInput").value = state.playerName || "";
      $("profilePhotoInput").value = "";
      renderProfilePreview();
      $("profileModal").classList.remove("hidden");
      loadWebProfileStats();
    });
    if ($("btnProfileOpenShop")) {
      $("btnProfileOpenShop").addEventListener("click", () => {
        $("profileModal").classList.add("hidden");
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === "viewFun"));
        document.querySelectorAll(".tab-view").forEach((v) => v.classList.toggle("active", v.id === "viewFun"));
        const shopPill = document.querySelector('[data-fun="funShopPanel"]');
        if (shopPill) shopPill.click();
      });
    }
    $("profilePhotoInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      draftProfilePhoto = f;
      const img = new Image();
      img.onload = () => {
        cropImg = img;
        cropZoom = 1;
        cropOffX = 0;
        cropOffY = 0;
        if ($("profileCropZoom")) $("profileCropZoom").value = "1";
        if ($("profileCropBox")) $("profileCropBox").classList.remove("hidden");
        drawCropCanvas();
      };
      img.src = URL.createObjectURL(f);
    });
    $("btnProfileCancel").addEventListener("click", () => $("profileModal").classList.add("hidden"));
    $("btnProfileSave").addEventListener("click", async () => {
      const newNick = $("profileNickInput").value.trim();
      if (newNick.length < 2) return;
      const btn = $("btnProfileSave");
      btn.disabled = true;
      let finalAvatar = draftProfileAvatar;
      if (draftProfilePhoto && supabaseClient) {
        const blob = cropImg ? await exportCroppedAvatarBlob() : await compressWebImageToBlob(draftProfilePhoto, 256, 0.80);
        if (blob) {
          const path = `avatars/${state.playerId}.jpg`;
          const { error } = await supabaseClient.storage.from("note_photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
          if (!error) {
            const { data: pub } = supabaseClient.storage.from("note_photos").getPublicUrl(path);
            if (pub && pub.publicUrl) finalAvatar = `${pub.publicUrl}?t=${Date.now()}`;
          }
        }
      }
      state.playerName = newNick;
      state.avatarUrl = finalAvatar || "";
      localStorage.setItem("lsvm_nickname", newNick);
      localStorage.setItem("lsvm_avatar", state.avatarUrl);
      renderTopAvatar();
      if (supabaseClient) {
        await supabaseClient.from("app_users").update({ nickname: newNick, avatar_url: state.avatarUrl || null }).eq("id", state.playerId);
      }
      btn.disabled = false;
      $("profileModal").classList.add("hidden");
      showToast("Профіль збережено");
    });

    // --- Web Cosmetics Shop ---
    let shopActiveCat = "AVATAR_FRAME";
    async function saveWebCosmetics(patch, toastMsg) {
      Object.assign(state, patch);
      localStorage.setItem("lsvm_coins", String(state.coins));
      localStorage.setItem("lsvm_owned_cosmetics", JSON.stringify(state.ownedCosmetics));
      localStorage.setItem("lsvm_avatar_frame", state.avatarFrame);
      localStorage.setItem("lsvm_nick_style", state.nickStyle);
      localStorage.setItem("lsvm_custom_tag", state.customTag);
      localStorage.setItem("lsvm_tag_style", state.tagStyle);
      localStorage.setItem("lsvm_profile_banner", state.profileBanner);
      localStorage.setItem("lsvm_banner_url", state.bannerUrl);
      localStorage.setItem("lsvm_win_sound_url", state.winSoundUrl);
      renderTopAvatar();
      renderWebShop();
      if (supabaseClient) {
        await supabaseClient.from("app_users").update({
          coins: state.coins,
          owned_cosmetics_json: state.ownedCosmetics,
          avatar_frame: state.avatarFrame,
          nick_style: state.nickStyle,
          custom_tag: state.customTag,
          tag_style: state.tagStyle,
          profile_banner: state.profileBanner,
          banner_url: state.bannerUrl || null,
          win_sound_url: state.winSoundUrl || null,
        }).eq("id", state.playerId);
      }
      if (toastMsg) showToast(toastMsg);
    }

    function renderWebShop() {
      if ($("shopNyGiftCard")) {
        $("shopNyGiftCard").classList.toggle("hidden", state.ownedCosmetics.includes("ny_2027_gift_claimed"));
      }
      if ($("shopCoinsBadge")) $("shopCoinsBadge").textContent = `🪙 ${state.coins}`;
      const prevAv = $("shopPreviewAvatar");
      if (prevAv) {
        applyFrameClass(prevAv, state.avatarFrame);
        if (state.avatarUrl && state.avatarUrl.startsWith("http")) {
          prevAv.innerHTML = `<img src="${escapeHtml(state.avatarUrl)}" alt="" />`;
        } else {
          prevAv.textContent = (state.playerName || "Λ").slice(0, 1).toUpperCase();
        }
      }
      if ($("shopPreviewName")) {
        $("shopPreviewName").innerHTML = styledNameHtml(
          state.playerName || "Гравець",
          state.nickStyle,
          state.customTag || (state.tagStyle !== "none" ? "кабан" : ""),
          state.tagStyle
        );
      }
      if ($("shopTagInputRow")) {
        $("shopTagInputRow").classList.toggle("hidden", shopActiveCat !== "TAG_STYLE");
      }
      if ($("shopBannerUploadRow")) {
        $("shopBannerUploadRow").classList.toggle("hidden", !(shopActiveCat === "PROFILE_BANNER" && state.ownedCosmetics.includes("banner_custom")));
      }
      if ($("shopTagInput") && $("shopTagInput").value !== state.customTag) {
        $("shopTagInput").value = state.customTag || "";
      }
      const list = $("shopItemsList");
      if (!list) return;
      const items = SHOP_CATALOG.filter((i) => i.cat === shopActiveCat);
      list.innerHTML = items.map((item) => {
        const owned = item.price === 0 || state.ownedCosmetics.includes(item.id);
        const equipped =
          (item.cat === "AVATAR_FRAME" && state.avatarFrame === item.id) ||
          (item.cat === "NICK_STYLE" && state.nickStyle === item.id) ||
          (item.cat === "TAG_STYLE" && state.tagStyle === item.id);
        const canAfford = state.coins >= item.price;
        const previewHtml = item.cat === "NICK_STYLE"
          ? styledNameHtml(state.playerName || "Гравець", item.id, "", "none")
          : item.cat === "TAG_STYLE" && item.id !== "none"
            ? `${escapeHtml(item.title)} <span class="tag-pill tag-${escapeHtml(item.id)}">${escapeHtml(state.customTag || "кабан")}</span>`
            : escapeHtml(item.title);
        const btnLabel = equipped ? "✓ Одягнено" : owned ? "Одягнути" : `🪙 ${item.price}`;
        const btnClass = equipped ? "btn btn-secondary" : owned ? "btn btn-secondary" : "btn btn-primary";
        const disabled = (!owned && !canAfford) || equipped ? "disabled" : "";
        return `
          <div class="card row-between" style="padding:12px;">
            <div>
              <div class="title-sm">${previewHtml}</div>
              <div class="label-small muted">${item.price === 0 ? "Базовий" : `🪙 ${item.price} коїнів`}</div>
            </div>
            <button class="${btnClass} shop-action-btn" data-id="${escapeHtml(item.id)}" data-cat="${escapeHtml(item.cat)}" data-price="${item.price}" ${disabled}>${btnLabel}</button>
          </div>
        `;
      }).join("");
      list.querySelectorAll(".shop-action-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.id;
          const cat = btn.dataset.cat;
          const price = parseInt(btn.dataset.price || "0", 10);
          const owned = price === 0 || state.ownedCosmetics.includes(id);
          if (!owned && state.coins < price) return showToast("Не вистачає коїнів");
          const patch = {};
          if (!owned) {
            patch.coins = Math.max(0, state.coins - price);
            patch.ownedCosmetics = [...new Set([...state.ownedCosmetics, id])];
          }
          if (cat === "AVATAR_FRAME") patch.avatarFrame = id;
          if (cat === "NICK_STYLE") patch.nickStyle = id;
          if (cat === "PROFILE_BANNER") patch.profileBanner = id;
          if (cat === "TAG_STYLE") {
            patch.tagStyle = id;
            if (id !== "none" && !state.customTag) patch.customTag = "кабан";
          }
          await saveWebCosmetics(patch, owned ? "Одягнено!" : "Куплено та одягнено!");
        });
      });
    }

    if ($("shopBannerFileInput")) {
      $("shopBannerFileInput").addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f || !supabaseClient) return;
        const img = new Image();
        img.onload = async () => {
          const out = document.createElement("canvas");
          out.width = 720;
          out.height = 240;
          const ctx = out.getContext("2d");
          const s = Math.max(720 / img.width, 240 / img.height);
          const w = img.width * s;
          const h = img.height * s;
          ctx.drawImage(img, (720 - w) / 2, (240 - h) / 2, w, h);
          out.toBlob(async (blob) => {
            if (!blob) return;
            const path = `banners/${state.playerId}.jpg`;
            const { error } = await supabaseClient.storage.from("note_photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
            if (!error) {
              const { data: pub } = supabaseClient.storage.from("note_photos").getPublicUrl(path);
              if (pub && pub.publicUrl) {
                await saveWebCosmetics({ profileBanner: "banner_custom", bannerUrl: `${pub.publicUrl}?t=${Date.now()}` }, "Свій фон збережено!");
              }
            }
          }, "image/jpeg", 0.82);
        };
        img.src = URL.createObjectURL(f);
      });
    }

    document.querySelectorAll(".shop-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        shopActiveCat = btn.dataset.cat || "AVATAR_FRAME";
        document.querySelectorAll(".shop-cat-btn").forEach((b) => b.classList.toggle("active", b === btn));
        renderWebShop();
      });
    });
    if ($("btnShopSaveTag")) {
      $("btnShopSaveTag").addEventListener("click", async () => {
        const clean = ($("shopTagInput").value || "").trim().slice(0, 12);
        await saveWebCosmetics({ customTag: clean }, "Приписку збережено!");
      });
    }
    if ($("btnClaimNyGift")) {
      $("btnClaimNyGift").addEventListener("click", async () => {
        if (state.ownedCosmetics.includes("ny_2027_gift_claimed")) return;
        await saveWebCosmetics({
          coins: state.coins + 200,
          ownedCosmetics: [...new Set([...state.ownedCosmetics, "ny_2027_gift_claimed"])],
        }, "З Новим роком! +200 монет!");
      });
    }

    // --- Winter Mode: Snowfall Canvas + Top Neon Garland ---
    (function initWebWinterMode() {
      let winterOn = localStorage.getItem("lsvm_winter_mode") !== "0";
      const cvs = $("snowCanvas");
      const garland = $("winterGarland");
      const btn = $("btnWinterToggle");
      if (garland) {
        const colors = ["#fbbf24", "#ff4d5a", "#38bdf8", "#34d399"];
        garland.innerHTML = Array.from({ length: 11 }, (_, i) => {
          const c = colors[i % colors.length];
          return `<span class="winter-bulb" style="background:${c};box-shadow:0 0 8px ${c};animation-delay:${(i * 0.22).toFixed(2)}s"></span>`;
        }).join("");
      }
      const flakes = Array.from({ length: 34 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 1.4 + Math.random() * 2.4,
        sp: 0.0005 + Math.random() * 0.0012,
        a: 0.22 + Math.random() * 0.45,
        sway: Math.random() * Math.PI * 2,
      }));
      function applyWinterVisibility() {
        if (cvs) cvs.classList.toggle("hidden", !winterOn);
        if (garland) garland.classList.toggle("hidden", !winterOn);
        if (btn) btn.style.opacity = winterOn ? "1" : "0.45";
      }
      applyWinterVisibility();
      if (btn) {
        btn.addEventListener("click", () => {
          winterOn = !winterOn;
          localStorage.setItem("lsvm_winter_mode", winterOn ? "1" : "0");
          applyWinterVisibility();
        });
      }
      if (cvs) {
        const ctx = cvs.getContext("2d");
        function resize() {
          cvs.width = window.innerWidth;
          cvs.height = window.innerHeight;
        }
        resize();
        window.addEventListener("resize", resize);
        function tick() {
          if (winterOn) {
            ctx.clearRect(0, 0, cvs.width, cvs.height);
            ctx.fillStyle = "#e0f2fe";
            for (const f of flakes) {
              f.y = (f.y + f.sp) % 1;
              f.sway += 0.015;
              const px = (f.x * cvs.width + Math.sin(f.sway) * 14 + cvs.width) % cvs.width;
              const py = f.y * cvs.height;
              ctx.globalAlpha = f.a;
              ctx.beginPath();
              ctx.arc(px, py, f.r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }
    })();

    $("btnOnboardingSave").addEventListener("click", async () => {
      const n = $("onboardingNickInput").value.trim();
      const pin = $("onboardingPinInput").value.replace(/\D/g, "").slice(0, 4);
      if (n.length < 2 || pin.length !== 4) {
        showToast("Введи нік і 4 цифри PIN");
        return;
      }
      $("nickModal").classList.add("hidden");
      await registerOrRecoverWebUser(n, pin);
    });
    $("btnRetryApproval").addEventListener("click", () => syncWebUserProfile());

    $("playerNameInput").addEventListener("change", (e) => {
      const val = e.target.value.trim();
      if (val) {
        state.musicNick = val;
        localStorage.setItem("lsvm_music_nick", val);
      }
    });

    $("btnToggleNotesMap").addEventListener("click", () => {
      state.notesMapMode = !state.notesMapMode;
      $("btnToggleNotesMap").textContent = state.notesMapMode ? `☰ Всі (${state.sharedNotes.length})` : "🗺 Карта";
      $("btnNotesSatellite").classList.toggle("hidden", !state.notesMapMode);
      $("notesMapContainer").classList.toggle("hidden", !state.notesMapMode);
      $("notesListContainer").classList.toggle("hidden", state.notesMapMode);
      if (state.notesMapMode) {
        ensureNotesMapInitialized();
        setTimeout(() => state.notesMap && state.notesMap.resize(), 100);
      }
    });
    $("btnNotesSatellite").addEventListener("click", (e) => {
      state.notesSatellite = !state.notesSatellite;
      e.currentTarget.classList.toggle("active", state.notesSatellite);
      if (state.notesMap) state.notesMap.setStyle(currentNotesMapStyle());
    });

    let draftNotePhotoFile = null;

    function compressWebImageToBlob(file, maxDim = 1280, quality = 0.75) {
      return new Promise((resolve) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(null);
        };
        img.src = url;
      });
    }

    function updateNoteColorDots() {
      document.querySelectorAll(".note-color-dot").forEach((dot) => {
        const active = (dot.dataset.color || "").toLowerCase() === (state.draftNoteColor || "#E05263").toLowerCase();
        dot.style.border = active ? "3px solid var(--text)" : "1.5px solid rgba(128,128,128,0.4)";
        dot.style.transform = active ? "scale(1.16)" : "scale(1)";
      });
    }
    document.querySelectorAll(".note-color-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        state.draftNoteColor = dot.dataset.color || "#E05263";
        updateNoteColorDots();
      });
    });

    $("btnAddNote").addEventListener("click", () => {
      $("noteTitleInput").value = "";
      $("noteBodyInput").value = "";
      state.draftNoteLat = null;
      state.draftNoteLng = null;
      state.draftNoteColor = "#E05263";
      updateNoteColorDots();
      draftNotePhotoFile = null;
      $("notePhotoInput").value = "";
      $("notePhotoBtnText").textContent = "Додати фото";
      $("notePhotoPreview").classList.add("hidden");
      $("noteCoordsLabel").classList.add("hidden");
      $("noteEditorModal").classList.remove("hidden");
    });

    $("notePhotoInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      draftNotePhotoFile = file;
      $("notePhotoBtnText").textContent = "Фото вибрано ✓";
      $("notePhotoPreview").src = URL.createObjectURL(file);
      $("notePhotoPreview").classList.remove("hidden");
    });

    $("btnNoteMyLocation").addEventListener("click", () => {
      if (!navigator.geolocation) {
        showToast("Геолокація недоступна в цьому браузері");
        return;
      }
      showToast("Шукаємо твою локацію…");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.draftNoteLat = pos.coords.latitude;
          state.draftNoteLng = pos.coords.longitude;
          $("noteCoordsLabel").textContent = `📍 ${state.draftNoteLat.toFixed(5)}, ${state.draftNoteLng.toFixed(5)}`;
          $("noteCoordsLabel").classList.remove("hidden");
          showToast("Локацію додано!");
        },
        () => showToast("Не вдалося отримати GPS — дозволь геолокацію або обери на карті"),
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });

    $("btnPickNotePin").addEventListener("click", () => {
      $("noteEditorModal").classList.add("hidden");
      state.notesMapMode = true;
      state.pickingNotePin = true;
      $("btnToggleNotesMap").textContent = "☰ Список";
      $("btnNotesSatellite").classList.remove("hidden");
      $("notesMapContainer").classList.remove("hidden");
      $("notesListContainer").classList.add("hidden");
      $("notesPickBanner").classList.remove("hidden");
      ensureNotesMapInitialized();
      setTimeout(() => state.notesMap && state.notesMap.resize(), 100);
    });
    $("btnNoteCancel").addEventListener("click", () => $("noteEditorModal").classList.add("hidden"));
    $("btnNoteSave").addEventListener("click", async () => {
      const title = $("noteTitleInput").value.trim();
      if (!title || !supabaseClient) return;
      const btn = $("btnNoteSave");
      btn.disabled = true;
      const noteId = crypto.randomUUID();
      let photoUrl = null;
      if (draftNotePhotoFile) {
        try {
          const blob = await compressWebImageToBlob(draftNotePhotoFile, 1280, 0.75);
          if (blob) {
            const path = `${noteId}.jpg`;
            const { error } = await supabaseClient.storage
              .from("note_photos")
              .upload(path, blob, { contentType: "image/jpeg", upsert: true });
            if (!error) {
              const { data: pub } = supabaseClient.storage.from("note_photos").getPublicUrl(path);
              photoUrl = pub && pub.publicUrl ? pub.publicUrl : null;
            }
          }
        } catch (_) {}
      }
      const ttlMode = $("noteTtlSelect") ? $("noteTtlSelect").value : "FOREVER";
      let expiresAt = null;
      if (ttlMode === "7D") expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
      else if (ttlMode === "30D") expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
      else if (ttlMode === "CUSTOM" && $("noteExpireDateInput") && $("noteExpireDateInput").value) {
        expiresAt = new Date($("noteExpireDateInput").value + "T23:59:59").toISOString();
      }
      const item = {
        id: noteId,
        title,
        body: $("noteBodyInput").value.trim(),
        latitude: state.draftNoteLat,
        longitude: state.draftNoteLng,
        visibility_group: state.canPickNoteGroup ? ($("noteGroupSelect").value || "Усім") : "Усім",
        created_by: state.playerName || "iPhone",
        photo_url: photoUrl,
        marker_color: state.draftNoteColor || "#E05263",
        expires_at: expiresAt,
        note_kind: $("noteKindSelect") ? $("noteKindSelect").value : "NOTE",
      };
      btn.disabled = false;
      $("noteEditorModal").classList.add("hidden");
      await supabaseClient.from("shared_notes").upsert(item);
      await loadSharedNotes();
      showToast("Нотатку збережено");
    });
    $("btnNoteDetailClose").addEventListener("click", () => $("noteDetailModal").classList.add("hidden"));
    $("btnNoteDetailDelete").addEventListener("click", async () => {
      const id = state.selectedNoteId;
      if (!id) return;
      $("noteDetailModal").classList.add("hidden");
      state.sharedNotes = state.sharedNotes.filter((n) => n.id !== id);
      renderSharedNotes();
      if (supabaseClient) await supabaseClient.from("shared_notes").delete().eq("id", id);
      showToast("Нотатку видалено");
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
    $("btnQuickRestockToday").addEventListener("click", () => {
      quickUpdateStore(todayKyivIso());
    });
    $("btnDetailDelete").addEventListener("click", deleteSelectedStore);

    $("btnCopyMonFri").addEventListener("click", () => {
      const monVal = $("edSched_mon").value;
      ["tue", "wed", "thu", "fri"].forEach((k) => {
        $(`edSched_${k}`).value = monVal;
      });
    });
    $("btnEditorCancel").addEventListener("click", () => $("storeEditorModal").classList.add("hidden"));
    $("btnEditorSave").addEventListener("click", saveStoreFromEditor);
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
    if (state.map) {
      state.map.setStyle(currentMapStyle());
    }
    if (state.notesMap) {
      state.notesMap.setStyle(currentNotesMapStyle());
    }
    drawWebWheel();
  }

  // ---------- Fun & Tools: Wheel of Fortune, Coin Flip, Imposter ----------
  const DEFAULT_WEB_WHEEL = ["Піца", "Шаурма", "Суші", "Бургери", "Кава", "Сешки"];
  let wheelItems = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem("lsvm_wheel_items") || "null");
      if (Array.isArray(saved) && saved.length >= 2) return saved;
    } catch (_) {}
    return [...DEFAULT_WEB_WHEEL];
  })();
  let wheelAngle = 0;
  let wheelSpinning = false;

  function saveWheelItems() {
    localStorage.setItem("lsvm_wheel_items", JSON.stringify(wheelItems));
  }

  function renderWheelOptions() {
    const box = $("wheelOptionsList");
    if (!box) return;
    box.innerHTML = "";
    wheelItems.forEach((opt, idx) => {
      const chip = document.createElement("button");
      chip.className = "chip";
      chip.textContent = wheelItems.length > 2 ? `${opt} ×` : opt;
      chip.addEventListener("click", () => {
        if (wheelSpinning || wheelItems.length <= 2) return;
        wheelItems.splice(idx, 1);
        saveWheelItems();
        renderWheelOptions();
        drawWebWheel();
      });
      box.appendChild(chip);
    });
  }

  function drawWebWheel() {
    const canvas = $("wheelCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 8;
    const style = getComputedStyle(document.documentElement);
    const accent = style.getPropertyValue("--accent").trim() || "#D65A62";
    const surface = style.getPropertyValue("--surface").trim() || "#FFFFFF";
    const colors = [accent, "#3B82F6", "#2ED573", "#FFB020", "#9B5DE5", "#00BBF9", "#F15BB5", "#00F5D4"];

    ctx.clearRect(0, 0, size, size);
    const n = wheelItems.length;
    const sweep = (Math.PI * 2) / n;

    for (let i = 0; i < n; i++) {
      const start = wheelAngle + i * sweep;
      const end = start + sweep;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start, end);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = surface;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(start + sweep / 2);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#FFFFFF";
      ctx.font = `700 ${n > 8 ? 13 : 15}px -apple-system, sans-serif`;
      const label = wheelItems[i].length > 11 ? wheelItems[i].slice(0, 10) + "…" : wheelItems[i];
      ctx.fillText(label, r * 0.62, 0);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, 24, 0, Math.PI * 2);
    ctx.fillStyle = surface;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = "900 18px -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Λ", cx, cy + 1);
  }

  function spinWebWheel() {
    if (wheelSpinning || wheelItems.length < 2) return;
    wheelSpinning = true;
    $("wheelWinner").classList.add("hidden");
    const startAngle = wheelAngle;
    const totalDelta = (5 + Math.random() * 4) * Math.PI * 2 + Math.random() * Math.PI * 2;
    const duration = 3500;
    const startTime = performance.now();

    function frame(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3.6);
      wheelAngle = startAngle + totalDelta * ease;
      drawWebWheel();
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        const norm = ((wheelAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const pointer = ((Math.PI * 1.5 - norm) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        const idx = Math.floor(pointer / ((Math.PI * 2) / wheelItems.length)) % wheelItems.length;
        $("wheelWinner").textContent = wheelItems[idx];
        $("wheelWinner").classList.remove("hidden");
        wheelSpinning = false;
      }
    }
    requestAnimationFrame(frame);
  }

  const CLASH_CARDS = [
    "Mega Knight", "P.E.K.K.A", "Hog Rider", "Balloon", "Miner", "Princess", "The Log",
    "Electro Wizard", "Lumberjack", "Sparky", "Graveyard", "Lava Hound", "Inferno Dragon",
    "Bandit", "Night Witch", "Magic Archer", "Royal Ghost", "Ram Rider", "Mother Witch",
    "Archer Queen", "Golden Knight", "Skeleton King", "Mighty Miner", "Monk", "Little Prince",
    "Goblin Barrel", "Prince", "Dark Prince", "Giant Skeleton", "Golem", "Electro Giant",
    "Royal Giant", "Elite Barbarians", "Valkyrie", "Musketeer", "Mini P.E.K.K.A", "Witch",
    "Wizard", "Baby Dragon", "Executioner", "Bowler", "X-Bow", "Mortar", "Sparky",
    "Firecracker", "Dart Goblin", "Wall Breakers", "Ice Wizard", "Phoenix", "Tornado",
  ];
  let impPlayers = 4;
  let impSpies = 1;
  let impRoles = [];
  let impSecretCard = "";
  let impTurn = 0;

  let coinHeads = 0;
  let coinTails = 0;
  let coinBusy = false;

  function initFunAndTools() {
    document.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.fun;
        document.querySelectorAll(".sub-pill").forEach((b) => b.classList.toggle("active", b === btn));
        ["funQuotesPanel", "funShopPanel", "funWishlistPanel", "funSoundboardPanel", "funWheelPanel", "funCoinPanel", "funImposterPanel", "funHeroesPanel"].forEach((id) => {
          $(id).classList.toggle("hidden", id !== target);
        });
        if (target === "funShopPanel") renderWebShop();
        if (target === "funWheelPanel") drawWebWheel();
        if (target === "funQuotesPanel") loadWebQuotes();
        if (target === "funWishlistPanel") loadWebWishlist();
        if (target === "funSoundboardPanel") loadWebSounds();
      });
    });

    renderWheelOptions();
    drawWebWheel();
    $("btnWheelSpin").addEventListener("click", spinWebWheel);
    $("wheelCanvas").addEventListener("click", spinWebWheel);
    $("btnWheelAdd").addEventListener("click", () => {
      const val = $("wheelOptionInput").value.trim();
      if (!val || wheelItems.length >= 16) return;
      wheelItems.push(val);
      $("wheelOptionInput").value = "";
      saveWheelItems();
      renderWheelOptions();
      drawWebWheel();
    });

    $("btnWebCoinFlip").addEventListener("click", () => {
      if (coinBusy) return;
      coinBusy = true;
      const disc = $("webCoinDisc");
      disc.classList.remove("flipping");
      void disc.offsetWidth;
      disc.classList.add("flipping");
      $("webCoinResult").textContent = "…";
      setTimeout(() => {
        const isHeads = Math.random() < 0.5;
        if (isHeads) coinHeads++;
        else coinTails++;
        const label = isHeads ? "ОРЕЛ" : "РЕШКА";
        disc.textContent = label;
        $("webCoinResult").textContent = label;
        $("webCoinStats").textContent = `Орел: ${coinHeads} · Решка: ${coinTails}`;
        disc.classList.remove("flipping");
        coinBusy = false;
      }, 900);
    });

    const syncImpCounts = () => {
      $("impPlayersVal").textContent = String(impPlayers);
      $("impSpiesVal").textContent = String(impSpies);
    };
    $("btnImpPlayersDec").addEventListener("click", () => {
      impPlayers = Math.max(3, impPlayers - 1);
      impSpies = Math.min(impSpies, Math.max(1, impPlayers - 2));
      syncImpCounts();
    });
    $("btnImpPlayersInc").addEventListener("click", () => {
      impPlayers = Math.min(12, impPlayers + 1);
      syncImpCounts();
    });
    $("btnImpSpiesDec").addEventListener("click", () => {
      impSpies = Math.max(1, impSpies - 1);
      syncImpCounts();
    });
    $("btnImpSpiesInc").addEventListener("click", () => {
      impSpies = Math.min(Math.max(1, Math.floor(impPlayers / 3)), impSpies + 1);
      syncImpCounts();
    });
    $("btnImpStart").addEventListener("click", () => {
      impSecretCard = CLASH_CARDS[Math.floor(Math.random() * CLASH_CARDS.length)];
      impRoles = Array(impPlayers).fill(impSecretCard);
      const spySet = new Set();
      while (spySet.size < impSpies) spySet.add(Math.floor(Math.random() * impPlayers));
      spySet.forEach((i) => { impRoles[i] = "ШПИГУН 🕵️"; });
      impTurn = 0;
      $("impSetupPanel").classList.add("hidden");
      $("impActivePanel").classList.add("hidden");
      $("impPassPanel").classList.remove("hidden");
      $("impPlayerHeader").textContent = `ГРАВЕЦЬ 1 / ${impPlayers}`;
      $("impRevealBox").textContent = "Натисни, щоб побачити роль";
      $("btnImpReveal").classList.remove("hidden");
      $("btnImpNext").classList.add("hidden");
    });
    $("btnImpReveal").addEventListener("click", () => {
      $("impRevealBox").textContent = impRoles[impTurn];
      $("btnImpReveal").classList.add("hidden");
      $("btnImpNext").classList.remove("hidden");
    });
    $("btnImpNext").addEventListener("click", () => {
      impTurn++;
      if (impTurn >= impPlayers) {
        $("impPassPanel").classList.add("hidden");
        $("impActivePanel").classList.remove("hidden");
        $("impAnswerBox").classList.add("hidden");
      } else {
        $("impPlayerHeader").textContent = `ГРАВЕЦЬ ${impTurn + 1} / ${impPlayers}`;
        $("impRevealBox").textContent = "Натисни, щоб побачити роль";
        $("btnImpReveal").classList.remove("hidden");
        $("btnImpNext").classList.add("hidden");
      }
    });
    $("btnImpShowAnswer").addEventListener("click", () => {
      $("impAnswerBox").textContent = `Картка: ${impSecretCard}`;
      $("impAnswerBox").classList.remove("hidden");
    });
    $("btnImpReset").addEventListener("click", () => {
      $("impActivePanel").classList.add("hidden");
      $("impSetupPanel").classList.remove("hidden");
    });

    // --- Band Year Sub-Game (Online Lobby + Solo + Λ Line Slider + Album Artwork & Preview) ---
    let bandYearsData = [];
    let albumYearsData = [];
    let yearRole = "SOLO"; // "HOST" | "GUEST" | "SOLO"
    let yearRoomCode = "";
    let yearChannel = null;
    let yearQueue = [];
    let yearPlayers = [];
    let yearCurrentRound = null;
    let yearHasSubmitted = false;
    let yearTimerId = null;

    fetchJsonWithRootFallback("band_years.json").then((d) => {
      if (Array.isArray(d)) bandYearsData = d;
    });
    fetchJsonWithRootFallback("album_years.json").then((d) => {
      if (Array.isArray(d)) albumYearsData = d;
    });

    function showYearSub(boxId) {
      ["yearHubBox", "yearJoinBox", "yearLobbyBox", "yearPlayBox", "yearRevealBox"].forEach((id) => {
        $(id).classList.toggle("hidden", id !== boxId);
      });
    }

    function syncYearSliderVisual(val) {
      const clamped = Math.min(2026, Math.max(1950, Number(val) || 1995));
      const slider = $("yearRangeSlider");
      slider.value = String(clamped);
      const pct = ((clamped - 1950) / (2026 - 1950)) * 100;
      slider.style.setProperty("--pct", `${pct}%`);
      $("yearSliderValue").textContent = String(clamped);
      if (!yearHasSubmitted) {
        $("btnYearSubmit").textContent = `✓ ПІДТВЕРДИТИ ${clamped}`;
      }
    }

    function sendYearEvent(evt, payloadObj) {
      if (!yearChannel) return;
      yearChannel.send({
        type: "broadcast",
        event: evt,
        payload: { type: evt, payloadJson: JSON.stringify(payloadObj) },
      });
    }

    async function leaveYearRoom() {
      clearInterval(yearTimerId);
      stopHostAudio();
      if (yearChannel && supabaseClient) {
        await supabaseClient.removeChannel(yearChannel);
      }
      yearChannel = null;
      yearRoomCode = "";
      yearCurrentRound = null;
    }

    function renderYearLobbyPlayers() {
      const box = $("yearLobbyPlayers");
      box.innerHTML = "";
      [...yearPlayers].sort((a, b) => (b.score || 0) - (a.score || 0)).forEach((p) => {
        const r = document.createElement("div");
        r.className = "stat-row";
        r.innerHTML = `<span>${escapeHtml(p.isHost ? `${p.playerName} (Хост)` : p.playerName)}</span><strong>${p.score || 0} б.</strong>`;
        box.appendChild(r);
      });
    }

    function broadcastYearLobby() {
      if (yearRole !== "HOST") return;
      sendYearEvent("YEAR_LOBBY", {
        roomCode: yearRoomCode,
        genre: $("yearGenreSelect").value,
        mode: $("yearModeSelect").value,
        totalRounds: Math.min(30, Math.max(3, Number($("yearRoundsInput").value) || 8)),
        players: yearPlayers,
      });
    }

    function startYearTimer(sec) {
      clearInterval(yearTimerId);
      let left = sec;
      $("yearTimer").textContent = `${left}с`;
      yearTimerId = setInterval(() => {
        left = Math.max(0, left - 1);
        $("yearTimer").textContent = `${left}с`;
        if (left <= 0) {
          clearInterval(yearTimerId);
          if (yearRole === "HOST" || yearRole === "SOLO") finishYearHostRound();
        }
      }, 1000);
    }

    function applyYearRoundStart(sp) {
      yearCurrentRound = sp;
      yearHasSubmitted = false;
      $("yearMetaLabel").textContent = `РАУНД ${sp.roundIndex} / ${sp.totalRounds} · ${sp.genre}`;
      $("yearBandName").textContent = sp.bandName;
      const qType = sp.questionType || (sp.askDebut ? "DEBUT" : "FORMED");
      $("yearQuestionSub").textContent =
        qType === "DEBUT"
          ? `Рік дебютного альбому «${sp.debutAlbum}»`
          : qType === "ALBUM"
          ? `Рік виходу альбому «${sp.debutAlbum}»`
          : "Рік заснування гурту";
      const art = $("yearArtworkImg");
      if (sp.artworkUrl) {
        art.src = sp.artworkUrl;
        art.classList.remove("hidden");
      } else {
        art.classList.add("hidden");
      }
      $("yearRangeSlider").disabled = false;
      $("btnYearSubmit").disabled = false;
      $("yearSubmittedHint").classList.add("hidden");
      syncYearSliderVisual(1995);
      showYearSub("yearPlayBox");
      startYearTimer(sp.durationSec || 25);
    }

    function applyYearRoundEnd(ep) {
      clearInterval(yearTimerId);
      stopHostAudio();
      yearPlayers = ep.leaderboard || yearPlayers;
      $("yearRevealBand").textContent = ep.bandName;
      $("yearRevealAnswer").textContent = String(ep.targetYear);
      $("yearRevealSub").textContent =
        ep.extraHint || (ep.askDebut ? `Дебют: «${ep.debutAlbum}»` : `Засновано · Дебют: ${ep.debutYear}`);
      const box = $("yearRevealScores");
      box.innerHTML = "";
      [...yearPlayers].sort((a, b) => (a.lastDiff ?? 999) - (b.lastDiff ?? 999)).forEach((p) => {
        const r = document.createElement("div");
        r.className = "stat-row";
        const gTxt = p.lastGuess != null ? `${p.lastGuess} (±${p.lastDiff} р.)` : "Не встиг";
        r.innerHTML = `<span>${escapeHtml(p.playerName)}: ${gTxt}</span><strong>${p.score} б.${p.lastDelta ? ` (+${p.lastDelta})` : ""}</strong>`;
        box.appendChild(r);
      });
      const isHostOrSolo = yearRole === "HOST" || yearRole === "SOLO";
      $("btnYearNext").classList.toggle("hidden", !isHostOrSolo);
      $("btnYearNext").textContent = ep.isMatchFinished ? "В ЛОБІ" : "НАСТУПНИЙ РАУНД →";
      $("btnYearNext").dataset.finished = ep.isMatchFinished ? "1" : "0";
      showYearSub("yearRevealBox");
    }

    function finishYearHostRound() {
      if (!yearCurrentRound) return;
      clearInterval(yearTimerId);
      stopHostAudio();
      const q = yearQueue[yearCurrentRound.roundIndex - 1];
      if (!q) return;
      const targetYear = q.targetYear;
      const diffs = yearPlayers.map((p) => (p.lastDiff != null ? p.lastDiff : 999));
      const minDiff = Math.min(...diffs);
      yearPlayers.forEach((p) => {
        const d = p.lastDiff != null ? p.lastDiff : 999;
        const pts = d === 0 ? 3 : (yearPlayers.length > 1 && d === minDiff && d < 999) ? 1 : (yearPlayers.length === 1 && d <= 2 ? 2 : yearPlayers.length === 1 && d <= 5 ? 1 : 0);
        p.lastDelta = pts;
        p.score = (p.score || 0) + pts;
      });
      const endPayload = {
        roundIndex: yearCurrentRound.roundIndex,
        totalRounds: yearCurrentRound.totalRounds,
        bandName: q.bandName,
        questionType: q.questionType,
        askDebut: q.questionType === "DEBUT",
        debutAlbum: q.albumName,
        artworkUrl: yearCurrentRound.artworkUrl || "",
        targetYear,
        extraHint: q.extraHint,
        leaderboard: yearPlayers,
        isMatchFinished: yearCurrentRound.roundIndex >= yearCurrentRound.totalRounds,
      };
      if (yearRole === "HOST") sendYearEvent("YEAR_ROUND_END", endPayload);
      applyYearRoundEnd(endPayload);
    }

    function handleYearHostGuess(gp) {
      if (!yearCurrentRound || gp.roundIndex !== yearCurrentRound.roundIndex) return;
      const q = yearQueue[yearCurrentRound.roundIndex - 1];
      if (!q) return;
      const targetYear = q.targetYear;
      const p = yearPlayers.find((x) => x.playerId === gp.playerId);
      if (!p || p.hasAnswered) return;
      p.lastGuess = gp.guessedYear;
      p.lastDiff = Math.abs(gp.guessedYear - targetYear);
      p.hasAnswered = true;
      if (yearPlayers.every((x) => x.hasAnswered)) finishYearHostRound();
    }

    async function launchYearHostRound(nextIdx) {
      const q = yearQueue[nextIdx - 1];
      if (!q) {
        renderYearLobbyPlayers();
        showYearSub("yearLobbyBox");
        broadcastYearLobby();
        return;
      }
      stopHostAudio();
      yearPlayers.forEach((p) => {
        p.lastGuess = null;
        p.lastDiff = null;
        p.lastDelta = 0;
        p.hasAnswered = false;
      });
      let media = { previewUrl: "", artworkUrl: "" };
      if (q.questionType === "DEBUT" || q.questionType === "ALBUM") {
        media = await resolveItunesPreview({ artist: q.bandName, title: q.albumName });
      }
      const sp = {
        roundIndex: nextIdx,
        totalRounds: yearQueue.length,
        bandName: q.bandName,
        genre: q.genre,
        questionType: q.questionType,
        askDebut: q.questionType === "DEBUT",
        debutAlbum: q.albumName,
        artworkUrl: media.artworkUrl || "",
        durationSec: 25,
      };
      if (media.previewUrl) {
        const audio = $("hostAudioPlayer");
        if (audio) {
          audio.src = media.previewUrl;
          audio.play().catch(() => {});
        }
      }
      if (yearRole === "HOST") sendYearEvent("YEAR_ROUND_START", sp);
      applyYearRoundStart(sp);
    }

    async function openYearHostOrSolo(isSolo) {
      if (!isSolo && !supabaseClient) {
        showToast("Supabase не налаштовано");
        return;
      }
      await leaveYearRoom();
      yearRole = isSolo ? "SOLO" : "HOST";
      const nick = state.musicNick || state.playerName || "Гравець";
      yearPlayers = [{ playerId: state.playerId, playerName: nick, score: 0, isHost: true }];
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      yearRoomCode = isSolo ? "SOLO" : Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
      $("yearLobbyLabel").textContent = isSolo ? "РЕЖИМ" : "КОД КІМНАТИ";
      $("yearLobbyCode").textContent = yearRoomCode;
      $("yearHostControls").classList.remove("hidden");
      $("yearGuestWait").classList.add("hidden");
      renderYearLobbyPlayers();
      showYearSub("yearLobbyBox");

      if (!isSolo && supabaseClient) {
        const ch = supabaseClient.channel(`year:${yearRoomCode}`, { config: { broadcast: { self: false } } });
        ["YEAR_JOIN", "YEAR_GUESS"].forEach((evt) => {
          ch.on("broadcast", { event: evt }, ({ payload }) => {
            const raw = payload && payload.payloadJson ? payload.payloadJson : JSON.stringify(payload);
            let parsed = null;
            try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return; }
            if (evt === "YEAR_JOIN") {
              const ex = yearPlayers.find((p) => p.playerId === parsed.playerId);
              if (ex) ex.playerName = parsed.playerName;
              else yearPlayers.push({ playerId: parsed.playerId, playerName: parsed.playerName || "Гравець", score: 0, isHost: false });
              renderYearLobbyPlayers();
              broadcastYearLobby();
            } else if (evt === "YEAR_GUESS") {
              handleYearHostGuess(parsed);
            }
          });
        });
        ch.subscribe((st) => {
          if (st === "SUBSCRIBED") {
            broadcastYearLobby();
            showToast(`Кімната ${yearRoomCode} відкрита!`);
          }
        });
        yearChannel = ch;
      }
    }

    async function joinYearOnlineRoom() {
      const code = $("yearRoomCodeInput").value.trim().toUpperCase();
      if (code.length < 4 || !supabaseClient) return;
      await leaveYearRoom();
      yearRole = "GUEST";
      yearRoomCode = code;
      const ch = supabaseClient.channel(`year:${code}`, { config: { broadcast: { self: false } } });
      ["YEAR_LOBBY", "YEAR_ROUND_START", "YEAR_ROUND_END"].forEach((evt) => {
        ch.on("broadcast", { event: evt }, ({ payload }) => {
          const raw = payload && payload.payloadJson ? payload.payloadJson : JSON.stringify(payload);
          let parsed = null;
          try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return; }
          if (evt === "YEAR_LOBBY") {
            yearPlayers = parsed.players || [];
            renderYearLobbyPlayers();
          } else if (evt === "YEAR_ROUND_START") {
            applyYearRoundStart(parsed);
          } else if (evt === "YEAR_ROUND_END") {
            applyYearRoundEnd(parsed);
          }
        });
      });
      ch.subscribe((st) => {
        if (st === "SUBSCRIBED") {
          $("yearLobbyLabel").textContent = "КІМНАТА";
          $("yearLobbyCode").textContent = code;
          $("yearHostControls").classList.add("hidden");
          $("yearGuestWait").classList.remove("hidden");
          showYearSub("yearLobbyBox");
          sendYearEvent("YEAR_JOIN", { playerId: state.playerId, playerName: state.musicNick || state.playerName || "iPhone" });
        }
      });
      yearChannel = ch;
    }

    $("btnMusicGoYear").addEventListener("click", () => {
      showYearSub("yearHubBox");
      showMusicPanel("musicYearPanel");
    });
    $("btnYearBack").addEventListener("click", async () => {
      await leaveYearRoom();
      showMusicPanel("musicHubPanel");
    });
    $("btnYearGoJoin").addEventListener("click", () => showYearSub("yearJoinBox"));
    $("btnYearGoHost").addEventListener("click", () => openYearHostOrSolo(false));
    $("btnYearGoSolo").addEventListener("click", () => openYearHostOrSolo(true));
    $("btnYearJoinRoom").addEventListener("click", joinYearOnlineRoom);
    $("btnYearLeave").addEventListener("click", async () => {
      await leaveYearRoom();
      showYearSub("yearHubBox");
    });

    $("yearRangeSlider").addEventListener("input", (e) => syncYearSliderVisual(e.target.value));
    $("btnYearDec").addEventListener("click", () => {
      if (!yearHasSubmitted) syncYearSliderVisual(Number($("yearRangeSlider").value) - 1);
    });
    $("btnYearInc").addEventListener("click", () => {
      if (!yearHasSubmitted) syncYearSliderVisual(Number($("yearRangeSlider").value) + 1);
    });

    $("btnYearStart").addEventListener("click", () => {
      const genre = $("yearGenreSelect").value;
      const mode = $("yearModeSelect").value;
      const rounds = Math.min(30, Math.max(3, Number($("yearRoundsInput").value) || 8));
      const bandPool = genre === "Усі" ? [...bandYearsData] : bandYearsData.filter((b) => b.genre === genre);
      const albumPool = genre === "Усі" ? [...albumYearsData] : albumYearsData.filter((a) => a.genre === genre);
      const qs = [];
      if (mode === "FORMED") {
        bandPool.forEach((b) => qs.push({ bandName: b.name, genre: b.genre, questionType: "FORMED", albumName: b.debutAlbum, targetYear: b.formedYear, extraHint: `Засновано · Дебют: ${b.debutYear}` }));
      } else if (mode === "DEBUT") {
        bandPool.forEach((b) => qs.push({ bandName: b.name, genre: b.genre, questionType: "DEBUT", albumName: b.debutAlbum, targetYear: b.debutYear, extraHint: `Дебют: «${b.debutAlbum}»` }));
      } else if (mode === "ALBUMS") {
        albumPool.forEach((a) => qs.push({ bandName: a.artist, genre: a.genre, questionType: "ALBUM", albumName: a.album, targetYear: a.year, extraHint: `Альбом: «${a.album}»` }));
      } else {
        bandPool.forEach((b) => {
          qs.push({ bandName: b.name, genre: b.genre, questionType: "FORMED", albumName: b.debutAlbum, targetYear: b.formedYear, extraHint: `Засновано · Дебют: ${b.debutYear}` });
          qs.push({ bandName: b.name, genre: b.genre, questionType: "DEBUT", albumName: b.debutAlbum, targetYear: b.debutYear, extraHint: `Дебют: «${b.debutAlbum}»` });
        });
        albumPool.forEach((a) => qs.push({ bandName: a.artist, genre: a.genre, questionType: "ALBUM", albumName: a.album, targetYear: a.year, extraHint: `Альбом: «${a.album}»` }));
      }
      if (!qs.length) {
        showToast("Завантаж band_years.json та album_years.json на GitHub");
        return;
      }
      qs.sort(() => Math.random() - 0.5);
      yearQueue = qs.slice(0, rounds);
      launchYearHostRound(1);
    });

    $("btnYearSubmit").addEventListener("click", () => {
      if (yearHasSubmitted || !yearCurrentRound) return;
      yearHasSubmitted = true;
      const chosen = Number($("yearRangeSlider").value);
      $("yearRangeSlider").disabled = true;
      $("btnYearSubmit").disabled = true;
      $("btnYearSubmit").textContent = `ЗАФІКСОВАНО: ${chosen}`;
      if (yearRole !== "SOLO") $("yearSubmittedHint").classList.remove("hidden");
      const gp = {
        playerId: state.playerId,
        playerName: state.musicNick || state.playerName || "Гравець",
        roundIndex: yearCurrentRound.roundIndex,
        guessedYear: chosen,
      };
      if (yearRole === "HOST" || yearRole === "SOLO") handleYearHostGuess(gp);
      else sendYearEvent("YEAR_GUESS", gp);
    });

    $("btnYearNext").addEventListener("click", () => {
      if ($("btnYearNext").dataset.finished === "1") {
        renderYearLobbyPlayers();
        showYearSub("yearLobbyBox");
        broadcastYearLobby();
      } else if (yearCurrentRound) {
        launchYearHostRound(yearCurrentRound.roundIndex + 1);
      }
    });

    // --- Guess the Hero (Dota 2 + Brawl Stars) ---
    let heroesCatalog = { dota2: [], brawlStars: [] };
    let heroUniverse = "dota2";
    let heroDeck = [];
    let heroIdx = 0;
    let heroHistory = [];
    let heroTimerId = null;
    let heroTimeLeft = 60;

    fetchJsonWithRootFallback("heroes_catalog.json").then((d) => {
      if (d) heroesCatalog = d;
    });

    $("btnHeroUniDota").addEventListener("click", () => {
      heroUniverse = "dota2";
      $("btnHeroUniDota").classList.add("active");
      $("btnHeroUniBrawl").classList.remove("active");
    });
    $("btnHeroUniBrawl").addEventListener("click", () => {
      heroUniverse = "brawlStars";
      $("btnHeroUniBrawl").classList.add("active");
      $("btnHeroUniDota").classList.remove("active");
    });

    function showHeroCard() {
      const h = heroDeck[heroIdx];
      if (!h) return;
      $("heroPortrait").src = h.imageUrl;
      $("heroName").textContent = h.name;
      $("heroScore").textContent = `✅ ${heroHistory.filter((x) => x.ok).length}`;
    }

    function endHeroRound() {
      clearInterval(heroTimerId);
      $("heroPlayBox").classList.add("hidden");
      $("heroSummaryBox").classList.remove("hidden");
      const hits = heroHistory.filter((x) => x.ok).length;
      $("heroSummaryTitle").textContent = `Вгадано: ${hits} / ${heroHistory.length}`;
      const list = $("heroSummaryList");
      list.innerHTML = "";
      heroHistory.forEach((x) => {
        const r = document.createElement("div");
        r.className = "stat-row";
        r.innerHTML = `<span>${escapeHtml(x.name)}</span><strong>${x.ok ? "✅" : "⏭"}</strong>`;
        list.appendChild(r);
      });
    }

    function startHeroGame() {
      const src = heroesCatalog[heroUniverse] || [];
      if (!src.length) {
        showToast("Завантаж heroes_catalog.json на GitHub");
        return;
      }
      heroDeck = [...src].sort(() => Math.random() - 0.5);
      heroIdx = 0;
      heroHistory = [];
      heroTimeLeft = 60;
      $("heroSetupBox").classList.add("hidden");
      $("heroSummaryBox").classList.add("hidden");
      $("heroPlayBox").classList.remove("hidden");
      $("heroTimer").textContent = "60с";
      showHeroCard();
      clearInterval(heroTimerId);
      heroTimerId = setInterval(() => {
        heroTimeLeft--;
        $("heroTimer").textContent = `${heroTimeLeft}с`;
        if (heroTimeLeft <= 0) endHeroRound();
      }, 1000);
    }

    $("btnHeroStart").addEventListener("click", startHeroGame);
    $("btnHeroAgain").addEventListener("click", () => {
      $("heroSummaryBox").classList.add("hidden");
      $("heroSetupBox").classList.remove("hidden");
    });
    $("btnHeroStop").addEventListener("click", endHeroRound);
    $("btnHeroHit").addEventListener("click", () => {
      heroHistory.push({ name: heroDeck[heroIdx].name, ok: true });
      heroIdx = (heroIdx + 1) % heroDeck.length;
      showHeroCard();
    });
    $("btnHeroSkip").addEventListener("click", () => {
      heroHistory.push({ name: heroDeck[heroIdx].name, ok: false });
      heroIdx = (heroIdx + 1) % heroDeck.length;
      showHeroCard();
    });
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

  // ---------- Community Tools: Quotes, Wishlist, Soundboard, Profile Stats ----------
  let webQuotes = [];
  let webWishlist = [];
  let webSounds = [];
  let webSoundAudio = null;
  let draftWishPhotoFile = null;

  async function loadWebProfileStats() {
    const box = $("profileStatsBox");
    if (!box || !supabaseClient) return;
    box.innerHTML = "";
    try {
      const { data } = await supabaseClient.from("user_stats").select("*").eq("user_id", state.playerId).maybeSingle();
      if (!data) return;
      const wins = (data.music_wins || 0) + (data.year_wins || 0) + (data.alias_wins || 0);
      const games = (data.music_games || 0) + (data.year_games || 0) + (data.alias_games || 0);
      const badges = Array.isArray(data.badges_json) ? data.badges_json : [];
      if (games > 0) {
        const badgesHtml = badges.map((b) => `<span class="badge badge-ok" style="font-size:11px;">${escapeHtml(b)}</span>`).join(" ");
        box.innerHTML = `
          <div class="stat-row"><span>🏆 Перемог</span><strong>${wins} / ${games} ігор · 🔥 ${data.best_win_streak || 0}</strong></div>
          ${badgesHtml ? `<div class="chip-row" style="justify-content:center;flex-wrap:wrap;gap:4px;">${badgesHtml}</div>` : ""}
        `;
      }
    } catch (_) {}
  }

  async function loadWebQuotes() {
    if (!supabaseClient) return;
    try {
      const { data } = await supabaseClient.from("quotes").select("*").order("created_at", { ascending: false });
      webQuotes = data || [];
      renderWebQuotes();
    } catch (_) {}
  }

  function renderWebQuotes() {
    const randText = $("quoteRandomText");
    const randAuthor = $("quoteRandomAuthor");
    const box = $("quotesListBox");
    if (!box) return;
    if (!webQuotes.length) {
      if (randText) randText.textContent = "Поки немає цитат — додай першу!";
      if (randAuthor) randAuthor.textContent = "";
      box.innerHTML = "";
      return;
    }
    const pick = webQuotes[Math.floor(Math.random() * webQuotes.length)];
    if (randText) randText.textContent = `«${pick.text}»`;
    if (randAuthor) randAuthor.textContent = `— ${pick.author}`;
    box.innerHTML = webQuotes.map((q) => `
      <div class="store-card">
        <div style="font-style:italic;font-weight:600;">«${escapeHtml(q.text)}»</div>
        <div class="label-small">— ${escapeHtml(q.author)} · записав ${escapeHtml(q.created_by || "friend")}</div>
      </div>
    `).join("");
  }

  async function loadWebWishlist() {
    if (!supabaseClient) return;
    try {
      const { data: grpData } = await supabaseClient.from("app_groups").select("name");
      const sel = $("wishGroupSelect");
      if (sel && grpData && grpData.length) {
        const names = Array.from(new Set(["Усім", ...grpData.map((g) => g.name)]));
        sel.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
        sel.classList.toggle("hidden", !state.canPickNoteGroup);
      }
      const { data } = await supabaseClient.from("wishlist_items").select("*").order("created_at", { ascending: false });
      webWishlist = (data || []).filter((w) => {
        const g = w.visibility_group || "Усім";
        return g === "Усім" || state.groups.includes(g);
      });
      renderWebWishlist();
    } catch (_) {}
  }

  async function toggleWebWishVote(id, isLike) {
    const item = webWishlist.find((w) => w.id === id);
    if (!item || !supabaseClient) return;
    const me = state.playerId || state.playerName || "web";
    let likes = Array.isArray(item.likes_json) ? [...item.likes_json] : [];
    let dislikes = Array.isArray(item.dislikes_json) ? [...item.dislikes_json] : [];
    if (isLike) {
      if (likes.includes(me)) likes = likes.filter((x) => x !== me);
      else { likes.push(me); dislikes = dislikes.filter((x) => x !== me); }
    } else {
      if (dislikes.includes(me)) dislikes = dislikes.filter((x) => x !== me);
      else { dislikes.push(me); likes = likes.filter((x) => x !== me); }
    }
    item.likes_json = likes;
    item.dislikes_json = dislikes;
    renderWebWishlist();
    await supabaseClient.from("wishlist_items").update({ likes_json: likes, dislikes_json: dislikes }).eq("id", id);
  }

  function renderWebWishlist() {
    const box = $("wishlistListBox");
    if (!box) return;
    if (!webWishlist.length) {
      box.innerHTML = `<p class="muted">Поки порожньо — додай ідею куди піти!</p>`;
      return;
    }
    const me = state.playerId || state.playerName || "web";
    box.innerHTML = "";
    webWishlist.forEach((w) => {
      const likes = Array.isArray(w.likes_json) ? w.likes_json : [];
      const dislikes = Array.isArray(w.dislikes_json) ? w.dislikes_json : [];
      const card = document.createElement("div");
      card.className = "store-card stack-sm";
      card.innerHTML = `
        ${w.photo_url ? `<img src="${escapeHtml(w.photo_url)}" style="width:100%;max-height:170px;object-fit:cover;border-radius:12px;" alt="" />` : ""}
        <div class="title-md">${escapeHtml(w.title)}</div>
        ${w.body ? `<div class="muted">${escapeHtml(w.body)}</div>` : ""}
        <div class="label-small">${escapeHtml(w.created_by || "friend")}${w.visibility_group && w.visibility_group !== "Усім" ? ` · ${escapeHtml(w.visibility_group)}` : ""}</div>
        <div class="row">
          <button class="btn ${likes.includes(me) ? "btn-primary" : "btn-secondary"} wish-like-btn" style="flex:1;">👍 ${likes.length}</button>
          <button class="btn ${dislikes.includes(me) ? "btn-primary" : "btn-secondary"} wish-dislike-btn" style="flex:1;">👎 ${dislikes.length}</button>
        </div>
      `;
      card.querySelector(".wish-like-btn").addEventListener("click", () => toggleWebWishVote(w.id, true));
      card.querySelector(".wish-dislike-btn").addEventListener("click", () => toggleWebWishVote(w.id, false));
      box.appendChild(card);
    });
  }

  async function loadWebSounds() {
    if (!supabaseClient) return;
    try {
      const { data } = await supabaseClient.from("sound_clips").select("*").order("created_at", { ascending: false });
      webSounds = data || [];
      renderWebSounds();
    } catch (_) {}
  }

  function playWebTrombone() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const notes = [392, 369.99, 349.23, 329.63];
      let t = ctx.currentTime;
      notes.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f, t);
        const dur = idx === 3 ? 0.55 : 0.26;
        if (idx === 3) osc.frequency.linearRampToValueAtTime(f * 0.92, t + dur);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t); osc.stop(t + dur);
        t += dur;
      });
    } catch (_) {}
  }

  function renderWebSounds() {
    const box = $("soundClipsBox");
    if (!box) return;
    box.innerHTML = "";
    const tromboneBtn = document.createElement("button");
    tromboneBtn.className = "btn btn-secondary";
    tromboneBtn.style.cssText = "flex-direction:column;align-items:flex-start;padding:12px;height:76px;justify-content:space-between;";
    tromboneBtn.innerHTML = `<span style="font-size:20px;">🎺</span><span style="font-weight:700;">Тромбон</span>`;
    tromboneBtn.addEventListener("click", playWebTrombone);
    box.appendChild(tromboneBtn);

    webSounds.forEach((s) => {
      const btn = document.createElement("button");
      btn.className = "btn btn-secondary";
      btn.style.cssText = "flex-direction:column;align-items:flex-start;padding:12px;height:76px;justify-content:space-between;overflow:hidden;";
      const emoji = s.icon_emoji || "🔊";
      btn.innerHTML = `<span style="font-size:20px;">${escapeHtml(emoji)}</span><span style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;text-align:left;">${escapeHtml(s.title)}</span>`;
      btn.addEventListener("click", () => {
        if (webSoundAudio) { webSoundAudio.pause(); webSoundAudio = null; }
        webSoundAudio = new Audio(s.audio_url);
        webSoundAudio.play().catch(() => showToast("Не вдалося відтворити"));
      });
      btn.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        try {
          const resp = await fetch(s.audio_url);
          const blob = await resp.blob();
          const file = new File([blob], `${(s.title || "sound").replace(/\s+/g, "_")}.m4a`, { type: "audio/mp4" });
          if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: s.title });
          } else {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = file.name;
            a.click();
          }
        } catch (_) {
          window.open(s.audio_url, "_blank");
        }
      });
      box.appendChild(btn);
    });
  }

  function initCommunityTools() {
    if ($("noteTtlSelect")) {
      $("noteTtlSelect").addEventListener("change", () => {
        if ($("noteExpireDateInput")) {
          $("noteExpireDateInput").classList.toggle("hidden", $("noteTtlSelect").value !== "CUSTOM");
        }
      });
    }
    if ($("fullscreenPhotoModal")) {
      $("fullscreenPhotoModal").addEventListener("click", () => $("fullscreenPhotoModal").classList.add("hidden"));
    }
    if ($("noteDetailPhoto")) {
      $("noteDetailPhoto").style.cursor = "zoom-in";
      $("noteDetailPhoto").addEventListener("click", () => {
        if ($("noteDetailPhoto").src) {
          $("fullscreenPhotoImg").src = $("noteDetailPhoto").src;
          $("fullscreenPhotoModal").classList.remove("hidden");
        }
      });
    }
    if ($("btnQuoteRandom")) {
      $("btnQuoteRandom").addEventListener("click", renderWebQuotes);
    }
    if ($("btnQuoteAdd")) {
      $("btnQuoteAdd").addEventListener("click", async () => {
        const text = $("quoteTextInput").value.trim();
        const author = $("quoteAuthorInput").value.trim();
        if (!text || !author || !supabaseClient) return;
        $("quoteTextInput").value = "";
        $("quoteAuthorInput").value = "";
        await supabaseClient.from("quotes").upsert({
          id: crypto.randomUUID(),
          text,
          author,
          created_by: state.playerName || "iPhone",
        });
        await loadWebQuotes();
        showToast("Цитату додано!");
      });
    }
    if ($("wishPhotoInput")) {
      $("wishPhotoInput").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        draftWishPhotoFile = f;
        $("wishPhotoBtnText").textContent = "Фото ✓";
      });
    }
    if ($("btnWishAdd")) {
      $("btnWishAdd").addEventListener("click", async () => {
        const title = $("wishTitleInput").value.trim();
        if (!title || !supabaseClient) return;
        const id = crypto.randomUUID();
        let photoUrl = null;
        if (draftWishPhotoFile) {
          try {
            const img = new Image();
            const url = URL.createObjectURL(draftWishPhotoFile);
            const blob = await new Promise((resolve) => {
              img.onload = () => {
                URL.revokeObjectURL(url);
                let w = img.naturalWidth, h = img.naturalHeight;
                if (w > 1280 || h > 1280) { const s = 1280 / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
                const c = document.createElement("canvas"); c.width = w; c.height = h;
                c.getContext("2d").drawImage(img, 0, 0, w, h);
                c.toBlob((b) => resolve(b), "image/jpeg", 0.76);
              };
              img.onerror = () => resolve(null);
              img.src = url;
            });
            if (blob) {
              const path = `wishlist/${id}.jpg`;
              const { error } = await supabaseClient.storage.from("note_photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
              if (!error) {
                const { data: pub } = supabaseClient.storage.from("note_photos").getPublicUrl(path);
                if (pub && pub.publicUrl) photoUrl = pub.publicUrl;
              }
            }
          } catch (_) {}
        }
        const grp = state.canPickNoteGroup && $("wishGroupSelect") ? ($("wishGroupSelect").value || "Усім") : "Усім";
        await supabaseClient.from("wishlist_items").upsert({
          id,
          title,
          body: $("wishBodyInput").value.trim(),
          photo_url: photoUrl,
          visibility_group: grp,
          created_by: state.playerName || "iPhone",
          likes_json: [],
          dislikes_json: [],
        });
        $("wishTitleInput").value = "";
        $("wishBodyInput").value = "";
        draftWishPhotoFile = null;
        $("wishPhotoInput").value = "";
        $("wishPhotoBtnText").textContent = "Фото";
        await loadWebWishlist();
        showToast("Додано у вішліст!");
      });
    }
    if ($("btnSoundAdd")) {
      $("btnSoundAdd").addEventListener("click", async () => {
        const title = $("soundTitleInput").value.trim();
        const file = $("soundFileInput").files && $("soundFileInput").files[0];
        if (!title || !file || !supabaseClient) return;
        if (file.size > 1_500_000) {
          showToast("Файл завеликий (макс 1.5 МБ)");
          return;
        }
        const id = crypto.randomUUID();
        const ext = (file.name.split(".").pop() || "m4a").toLowerCase();
        const path = `sounds/${id}.${ext}`;
        const { error } = await supabaseClient.storage.from("note_photos").upload(path, file, { contentType: file.type || "audio/mp4", upsert: true });
        if (error) {
          showToast("Помилка завантаження");
          return;
        }
        const { data: pub } = supabaseClient.storage.from("note_photos").getPublicUrl(path);
        await supabaseClient.from("sound_clips").upsert({
          id,
          title,
          audio_url: pub.publicUrl,
          icon_emoji: ($("soundEmojiInput").value || "🔊").trim() || "🔊",
          duration_ms: 5000,
          created_by: state.playerName || "iPhone",
        });
        $("soundTitleInput").value = "";
        $("soundFileInput").value = "";
        await loadWebSounds();
        showToast("Звук збережено!");
      });
    }
  }

  // Boot
  initThemeAndSplash();
  initFunAndTools();
  initCommunityTools();
  initPlatform();
  initTabs();
  bindEvents();
  loadMusicLibrary();
  loadSecondHandData();
  loadWebQuotes();
})();
