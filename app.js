(() => {
  "use strict";

  const LOCAL_STORAGE_KEY = "lr_gold_player_state_v1";

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  const defaultState = () => ({
    currentTrackId: null,
    playbackRate: 1.0,
    volume: 1.0,
    muted: false,
    playMode: "continuous", // continuous | repeat-one | repeat-all | stop-after
    resumeOffsetSec: 2,
    theme: "light",
    filter: "all",
    bookmarkScope: "all",
    tracks: {}, // { [id]: { position, playCount, completed, customTitle } }
    bookmarks: [], // [{ id, trackId, time, memo, createdAt }]
    loops: [], // [{ id, trackId, a, b, memo }]
  });

  let appMode = "offline"; // "server" | "offline"
  let library = { album: "", artist: "", hasCover: false, coverBlob: null, tracks: [] };
  let state = defaultState();

  // Ephemeral runtime playback state
  let pendingSeekTime = null;
  let isScrubbing = false;
  let scrubPreviewTime = 0;
  let lastPausedAt = 0;
  let lastSaveTick = 0;
  let saveTimer = null;
  let noticeTimer = null;
  let editingTrackId = null;
  let activeBookmarkIdForQuickMemo = null;
  let isImporting = false;

  // Offline Blob URL lifecycle (for instant iOS background/lock-screen advance)
  let currentBlobUrl = null;
  let preloadedNext = null; // { trackId, url }
  let coverObjectUrl = null;
  let coverDataUrl = null;
  let loadRequestSeq = 0;

  // A-B Loop runtime
  let abA = null;
  let abB = null;
  let activeLoopId = null;
  let abRafId = null;

  // Sleep Timer runtime
  let sleepMode = "off"; // off | "10" | "15" | "30" | "track"
  let sleepEndsAt = 0;
  let sleepIntervalId = null;

  const audio = document.getElementById("audio-el");

  // DOM References
  const el = {
    albumTitle: document.getElementById("album-title"),
    overallStats: document.getElementById("overall-stats"),
    brandCover: document.getElementById("brand-cover"),
    deckCover: document.getElementById("deck-cover"),
    themeToggle: document.getElementById("theme-toggle"),
    themeLabel: document.getElementById("theme-label"),
    shortcutBtn: document.getElementById("shortcut-btn"),
    shortcutModal: document.getElementById("shortcut-modal"),
    shortcutClose: document.getElementById("shortcut-close"),
    settingsBtn: document.getElementById("settings-btn"),
    settingsPopover: document.getElementById("settings-popover"),
    resumeOffsetGroup: document.getElementById("resume-offset-group"),
    serverTransferSection: document.getElementById("server-transfer-section"),
    offlineStorageSection: document.getElementById("offline-storage-section"),
    offlineStorageInfo: document.getElementById("offline-storage-info"),
    settingsReimportBtn: document.getElementById("settings-reimport-btn"),
    clearOfflineBtn: document.getElementById("clear-offline-btn"),
    exportStateBtn: document.getElementById("export-state-btn"),
    importStateBtn: document.getElementById("import-state-btn"),
    importStateInput: document.getElementById("import-state-input"),

    importView: document.getElementById("import-view"),
    iosHomeTip: document.getElementById("ios-home-tip"),
    offlineImportBtn: document.getElementById("offline-import-btn"),
    offlineFileInput: document.getElementById("offline-file-input"),
    importProgressWrap: document.getElementById("import-progress-wrap"),
    importProgressBar: document.getElementById("import-progress-bar"),
    importProgressText: document.getElementById("import-progress-text"),
    importErrorText: document.getElementById("import-error-text"),
    workspaceMain: document.getElementById("workspace-main"),

    nowTrackNo: document.getElementById("now-track-no"),
    nowSection: document.getElementById("now-section"),
    nowBadge: document.getElementById("now-badge"),
    nowTitle: document.getElementById("now-title"),
    nowFilename: document.getElementById("now-filename"),
    nowPlaycount: document.getElementById("now-playcount"),
    nowCompleteBtn: document.getElementById("now-complete-btn"),

    scrubber: document.getElementById("scrubber"),
    scrubberTicks: document.getElementById("scrubber-ticks"),
    scrubberAb: document.getElementById("scrubber-ab"),
    scrubberFill: document.getElementById("scrubber-fill"),
    scrubberPins: document.getElementById("scrubber-pins"),
    scrubberThumb: document.getElementById("scrubber-thumb"),
    scrubberTooltip: document.getElementById("scrubber-tooltip"),
    timeCurrent: document.getElementById("time-current"),
    timeRemaining: document.getElementById("time-remaining"),
    timeDuration: document.getElementById("time-duration"),

    prevTrackBtn: document.getElementById("prev-track-btn"),
    nextTrackBtn: document.getElementById("next-track-btn"),
    skipBack10: document.getElementById("skip-back-10"),
    skipBack3: document.getElementById("skip-back-3"),
    skipFwd5: document.getElementById("skip-fwd-5"),
    skipFwd10: document.getElementById("skip-fwd-10"),
    playPauseBtn: document.getElementById("play-pause-btn"),
    restartBtn: document.getElementById("restart-btn"),
    addBookmarkBtn: document.getElementById("add-bookmark-btn"),
    volumeWrap: document.getElementById("volume-wrap"),
    muteBtn: document.getElementById("mute-btn"),
    volumeSlider: document.getElementById("volume-slider"),

    quickMemoBar: document.getElementById("quick-memo-bar"),
    quickMemoTime: document.getElementById("quick-memo-time"),
    quickMemoInput: document.getElementById("quick-memo-input"),
    quickMemoSave: document.getElementById("quick-memo-save"),
    quickMemoClose: document.getElementById("quick-memo-close"),

    speedDown: document.getElementById("speed-down"),
    speedUp: document.getElementById("speed-up"),
    speedValue: document.getElementById("speed-value"),
    speedPresets: document.getElementById("speed-presets"),

    abStatus: document.getElementById("ab-status"),
    abSetA: document.getElementById("ab-set-a"),
    abSetB: document.getElementById("ab-set-b"),
    abClear: document.getElementById("ab-clear"),
    abSaveClip: document.getElementById("ab-save-clip"),
    abAdjustRow: document.getElementById("ab-adjust-row"),
    abATime: document.getElementById("ab-a-time"),
    abBTime: document.getElementById("ab-b-time"),
    savedLoopsList: document.getElementById("saved-loops-list"),

    playModeSelect: document.getElementById("play-mode-select"),
    sleepSelect: document.getElementById("sleep-select"),
    sleepCountdown: document.getElementById("sleep-countdown"),
    playerNotice: document.getElementById("player-notice"),

    tabTracks: document.getElementById("tab-tracks"),
    tabBookmarks: document.getElementById("tab-bookmarks"),
    tabTracksCount: document.getElementById("tab-tracks-count"),
    tabBookmarksCount: document.getElementById("tab-bookmarks-count"),
    viewTracks: document.getElementById("view-tracks"),
    viewBookmarks: document.getElementById("view-bookmarks"),
    filterChips: document.getElementById("filter-chips"),
    trackList: document.getElementById("track-list"),
    bookmarkScopeGroup: document.getElementById("bookmark-scope-group"),
    bookmarkList: document.getElementById("bookmark-list"),
  };

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const s = Math.floor(sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    }
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function formatTotalDurationJa(totalSec) {
    const minsTotal = Math.round(totalSec / 60);
    const hrs = Math.floor(minsTotal / 60);
    const mins = minsTotal % 60;
    if (hrs > 0) return `${hrs}時間${mins}分`;
    return `${mins}分`;
  }

  function formatMb(bytes) {
    return `${Math.round(bytes / (1024 * 1024))}MB`;
  }

  function showNotice(msg, ms = 2600) {
    el.playerNotice.textContent = msg;
    el.playerNotice.classList.remove("hidden");
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      el.playerNotice.classList.add("hidden");
    }, ms);
  }

  function getTrackState(trackId) {
    if (!state.tracks[trackId]) {
      state.tracks[trackId] = {
        position: 0,
        playCount: 0,
        completed: false,
        customTitle: "",
      };
    }
    return state.tracks[trackId];
  }

  function getTrackById(id) {
    return library.tracks.find((t) => t.id === id) || null;
  }

  function getDisplayTitle(track) {
    const ts = state.tracks[track.id];
    return (ts && ts.customTitle) ? ts.customTitle : track.title;
  }

  function getCurrentTrack() {
    return getTrackById(state.currentTrackId) || library.tracks[0] || null;
  }

  function getCurrentDuration() {
    const track = getCurrentTrack();
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      return audio.duration;
    }
    return track ? track.duration || 0 : 0;
  }

  function getFilteredTracks() {
    const f = state.filter || "all";
    if (f === "all") return library.tracks;
    if (f === "incomplete") {
      return library.tracks.filter((t) => !getTrackState(t.id).completed);
    }
    return library.tracks.filter((t) => t.level === f);
  }

  function getNextTrackForAutoAdvance(currentTrack) {
    if (!currentTrack) return null;
    const list = getFilteredTracks();
    const pool = list.length > 0 ? list : library.tracks;
    const idx = pool.findIndex((t) => t.id === currentTrack.id);
    if (idx !== -1 && idx + 1 < pool.length) {
      return pool[idx + 1];
    }
    if (state.playMode === "repeat-all" && pool.length > 0) {
      return pool[0];
    }
    return null;
  }

  // Persistence
  function mergeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== "object") return base;
    return {
      ...base,
      ...raw,
      playbackRate: clamp(Number(raw.playbackRate) || 1.0, 0.5, 2.5),
      volume: raw.volume === 0 ? 0 : clamp(Number(raw.volume) || 1.0, 0, 1),
      muted: Boolean(raw.muted),
      resumeOffsetSec: [0, 2, 5].includes(Number(raw.resumeOffsetSec)) ? Number(raw.resumeOffsetSec) : 2,
      theme: raw.theme === "dark" ? "dark" : "light",
      playMode: ["continuous", "repeat-one", "repeat-all", "stop-after"].includes(raw.playMode)
        ? raw.playMode
        : "continuous",
      tracks: raw.tracks && typeof raw.tracks === "object" ? raw.tracks : {},
      bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks : [],
      loops: Array.isArray(raw.loops) ? raw.loops : [],
    };
  }

  function saveStateNow(useBeacon = false) {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}

    if (appMode !== "server") return;

    const payload = JSON.stringify(state);
    if (useBeacon && navigator.sendBeacon) {
      navigator.sendBeacon("./api/state", new Blob([payload], { type: "application/json" }));
      return;
    }

    fetch("./api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }

  function scheduleSave(immediate = false) {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}

    if (appMode !== "server") return;

    if (immediate) {
      clearTimeout(saveTimer);
      saveStateNow(false);
      return;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveStateNow(false);
    }, 600);
  }

  function persistCurrentPosition() {
    const track = getCurrentTrack();
    if (!track) return;
    const tState = getTrackState(track.id);
    const cur = isScrubbing ? scrubPreviewTime : audio.currentTime;
    if (Number.isFinite(cur) && cur >= 0) {
      tState.position = Math.round(cur * 10) / 10;
    }
  }

  // Offline Blob URL Management
  function clearPreloadedNext() {
    if (preloadedNext && preloadedNext.url && preloadedNext.url !== currentBlobUrl) {
      URL.revokeObjectURL(preloadedNext.url);
    }
    preloadedNext = null;
  }

  function clearAudioUrls() {
    clearPreloadedNext();
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
  }

  async function preloadNextTrack(nextTrack) {
    if (appMode !== "offline" || !nextTrack || !window.OfflineStore) return;
    if (preloadedNext && preloadedNext.trackId === nextTrack.id) return;

    clearPreloadedNext();
    const targetId = nextTrack.id;
    try {
      const blob = await window.OfflineStore.getTrackBlob(targetId);
      if (!blob) return;
      const current = getCurrentTrack();
      if (!current) return;
      const stillNext = getNextTrackForAutoAdvance(current);
      if (!stillNext || stillNext.id !== targetId) return;
      preloadedNext = { trackId: targetId, url: URL.createObjectURL(blob) };
    } catch (_) {}
  }

  // Theme & Settings
  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    el.themeLabel.textContent = state.theme === "dark" ? "昼モード" : "夜モード";
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", state.theme === "dark" ? "#12161F" : "#1E3252");
    }
  }

  function renderSettings() {
    el.resumeOffsetGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.offset) === state.resumeOffsetSec);
    });

    el.serverTransferSection.classList.toggle("hidden", appMode !== "server");
    el.offlineStorageSection.classList.toggle("hidden", appMode !== "offline");

    if (appMode === "offline") {
      const totalBytes = library.tracks.reduce((sum, t) => sum + (t.size || 0), 0);
      el.offlineStorageInfo.textContent = `保存済み: ${library.tracks.length}トラック（約${formatMb(totalBytes)}）`;
    }
  }

  function applyCoverAssets() {
    if (coverObjectUrl) {
      URL.revokeObjectURL(coverObjectUrl);
      coverObjectUrl = null;
    }
    coverDataUrl = null;

    if (appMode === "server" && library.hasCover) {
      el.brandCover.src = "./api/cover";
      el.deckCover.src = "./api/cover";
      return;
    }

    if (appMode === "offline" && library.coverBlob) {
      coverObjectUrl = URL.createObjectURL(library.coverBlob);
      el.brandCover.src = coverObjectUrl;
      el.deckCover.src = coverObjectUrl;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          coverDataUrl = reader.result;
          updateMediaSession();
        }
      };
      reader.readAsDataURL(library.coverBlob);
      return;
    }

    el.brandCover.src = "./icon.svg";
    el.deckCover.src = "./icon.svg";
  }

  // Playback Speed & Pitch Preservation
  function applyPlaybackRate(rate) {
    const clean = Math.round(clamp(rate, 0.5, 2.5) * 100) / 100;
    state.playbackRate = clean;
    audio.preservesPitch = true;
    audio.mozPreservesPitch = true;
    audio.webkitPreservesPitch = true;
    audio.playbackRate = clean;

    el.speedValue.textContent = `${clean.toFixed(2)}x`;
    el.speedPresets.querySelectorAll(".preset-btn").forEach((btn) => {
      const target = Number(btn.dataset.speed);
      btn.classList.toggle("active", Math.abs(target - clean) < 0.005);
    });
  }

  function applyVolume() {
    audio.volume = clamp(state.volume, 0, 1);
    audio.muted = state.muted;
    el.volumeSlider.value = String(state.muted ? 0 : state.volume);
    el.muteBtn.classList.toggle("is-muted", state.muted || state.volume === 0);
  }

  function startAudioPlayback() {
    lastPausedAt = 0;
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {});
    }
  }

  // Track Loading & Playback
  async function selectTrack(trackId, { autoplay = false, seekTo = null, preserveAb = false } = {}) {
    const nextTrack = getTrackById(trackId);
    if (!nextTrack) return;

    const prevTrack = getCurrentTrack();
    if (prevTrack && prevTrack.id !== nextTrack.id) {
      persistCurrentPosition();
    }

    if (!preserveAb && state.currentTrackId !== nextTrack.id) {
      clearAbLoop(false);
    }

    state.currentTrackId = nextTrack.id;
    const tState = getTrackState(nextTrack.id);
    const dur = nextTrack.duration || 0;

    let targetPos = seekTo !== null ? seekTo : (tState.position || 0);
    if (dur > 0 && targetPos >= dur - 2.5) {
      targetPos = 0;
    }

    const sameSrc = audio.getAttribute("data-track-id") === nextTrack.id;
    const seq = ++loadRequestSeq;

    if (!sameSrc) {
      pendingSeekTime = targetPos;
      if (appMode === "server") {
        audio.setAttribute("data-track-id", nextTrack.id);
        audio.src = nextTrack.url;
        audio.load();
        applyPlaybackRate(state.playbackRate);
        if (autoplay) startAudioPlayback();
      } else {
        // Offline mode: use preloaded URL synchronously if available (critical for iOS lock screen)
        let urlToUse = null;
        if (preloadedNext && preloadedNext.trackId === nextTrack.id) {
          urlToUse = preloadedNext.url;
          preloadedNext = null;
        } else {
          const blob = await window.OfflineStore.getTrackBlob(nextTrack.id);
          if (seq !== loadRequestSeq) return;
          if (!blob) {
            showNotice("保存済み音声の読み込みに失敗しました。再取り込みをお試しください。", 4000);
            return;
          }
          urlToUse = URL.createObjectURL(blob);
        }

        if (currentBlobUrl && currentBlobUrl !== urlToUse) {
          URL.revokeObjectURL(currentBlobUrl);
        }
        currentBlobUrl = urlToUse;
        audio.setAttribute("data-track-id", nextTrack.id);
        audio.src = currentBlobUrl;
        audio.load();
        applyPlaybackRate(state.playbackRate);
        if (autoplay) startAudioPlayback();
        preloadNextTrack(getNextTrackForAutoAdvance(nextTrack));
      }
    } else {
      if (seekTo !== null) {
        audio.currentTime = clamp(targetPos, 0, getCurrentDuration() || targetPos);
      }
      if (autoplay) startAudioPlayback();
    }

    hideQuickMemo();
    updateMediaSession();
    renderAll();
    scheduleSave(false);
  }

  function togglePlayPause() {
    const track = getCurrentTrack();
    if (!track) return;

    if (!audio.getAttribute("data-track-id")) {
      selectTrack(track.id, { autoplay: true });
      return;
    }

    if (audio.paused) {
      if (lastPausedAt > 0 && Date.now() - lastPausedAt >= 5000 && state.resumeOffsetSec > 0) {
        const minBound = abA !== null && abB !== null && audio.currentTime >= abA ? abA : 0;
        const rewound = Math.max(minBound, audio.currentTime - state.resumeOffsetSec);
        audio.currentTime = rewound;
      }
      applyPlaybackRate(state.playbackRate);
      startAudioPlayback();
    } else {
      audio.pause();
    }
  }

  function seekRelative(delta) {
    const dur = getCurrentDuration();
    if (!dur) return;
    const next = clamp(audio.currentTime + delta, 0, dur);
    audio.currentTime = next;
    persistCurrentPosition();
    updateScrubberUI();
    scheduleSave(false);
  }

  function stepTrack(direction) {
    const list = getFilteredTracks();
    const pool = list.length > 0 ? list : library.tracks;
    if (pool.length === 0) return;

    const current = getCurrentTrack();
    const idx = pool.findIndex((t) => current && t.id === current.id);
    const nextIdx = idx === -1 ? 0 : (idx + direction + pool.length) % pool.length;
    const wasPlaying = !audio.paused;
    selectTrack(pool[nextIdx].id, { autoplay: wasPlaying });
  }

  // A-B Loop
  function startAbWatcher() {
    stopAbWatcher();
    if (abA === null || abB === null || audio.paused) return;
    const tick = () => {
      if (abA !== null && abB !== null && !audio.paused) {
        if (audio.currentTime >= abB) {
          audio.currentTime = abA;
        }
        abRafId = requestAnimationFrame(tick);
      }
    };
    abRafId = requestAnimationFrame(tick);
  }

  function stopAbWatcher() {
    if (abRafId !== null) {
      cancelAnimationFrame(abRafId);
      abRafId = null;
    }
  }

  function clearAbLoop(render = true) {
    abA = null;
    abB = null;
    activeLoopId = null;
    stopAbWatcher();
    if (render) renderAbControls();
  }

  function setAbPoint(which) {
    const dur = getCurrentDuration();
    const now = clamp(audio.currentTime, 0, dur || audio.currentTime);
    activeLoopId = null;

    if (which === "a") {
      abA = now;
      if (abB !== null && abB <= abA + 0.5) {
        abB = null;
      }
    } else {
      if (abA === null) {
        abA = 0;
      }
      if (now < abA) {
        abB = abA;
        abA = now;
      } else {
        abB = now;
      }
      if (abB - abA < 0.5) {
        abB = Math.min(dur || abA + 1, abA + 0.5);
      }
      audio.currentTime = abA;
      if (audio.paused) {
        startAudioPlayback();
      } else {
        startAbWatcher();
      }
    }
    renderAbControls();
  }

  function adjustAbPoint(which, delta) {
    const dur = getCurrentDuration() || 99999;
    if (which === "a" && abA !== null) {
      const maxA = abB !== null ? abB - 0.5 : dur;
      abA = clamp(abA + delta, 0, maxA);
      activeLoopId = null;
    } else if (which === "b" && abB !== null) {
      const minB = abA !== null ? abA + 0.5 : 0.5;
      abB = clamp(abB + delta, minB, dur);
      activeLoopId = null;
    }
    renderAbControls();
  }

  function saveCurrentAbLoop() {
    const track = getCurrentTrack();
    if (!track || abA === null || abB === null) return;
    const label = `${formatTime(abA)} – ${formatTime(abB)}`;
    const memo = window.prompt("この区間のメモ（空欄でも保存できます）", "") ?? null;
    if (memo === null) return;
    const item = {
      id: uid(),
      trackId: track.id,
      a: Math.round(abA * 10) / 10,
      b: Math.round(abB * 10) / 10,
      memo: memo.trim() || label,
    };
    state.loops.push(item);
    activeLoopId = item.id;
    renderAbControls();
    scheduleSave(true);
    showNotice(`区間「${item.memo}」を保存しました`);
  }

  function renderAbControls() {
    const dur = getCurrentDuration();
    el.abSetA.classList.toggle("active", abA !== null);
    el.abSetB.classList.toggle("active", abB !== null);
    el.abClear.disabled = abA === null && abB === null;
    el.abSaveClip.disabled = abA === null || abB === null;

    if (abA === null && abB === null) {
      el.abStatus.textContent = "未設定";
      el.abAdjustRow.classList.add("hidden");
      el.scrubberAb.classList.add("hidden");
    } else if (abA !== null && abB === null) {
      el.abStatus.textContent = `A: ${formatTime(abA)}（B点待ち）`;
      el.abAdjustRow.classList.remove("hidden");
      el.abATime.textContent = formatTime(abA);
      el.abBTime.textContent = "--:--";
      if (dur > 0) {
        el.scrubberAb.classList.remove("hidden");
        el.scrubberAb.style.left = `${(abA / dur) * 100}%`;
        el.scrubberAb.style.width = "2px";
      }
    } else {
      el.abStatus.textContent = `ループ中 ${formatTime(abA)} – ${formatTime(abB)}`;
      el.abAdjustRow.classList.remove("hidden");
      el.abATime.textContent = formatTime(abA);
      el.abBTime.textContent = formatTime(abB);
      if (dur > 0) {
        el.scrubberAb.classList.remove("hidden");
        const leftPct = (abA / dur) * 100;
        const widthPct = Math.max(0.5, ((abB - abA) / dur) * 100);
        el.scrubberAb.style.left = `${leftPct}%`;
        el.scrubberAb.style.width = `${widthPct}%`;
      }
    }

    const track = getCurrentTrack();
    const trackLoops = track ? state.loops.filter((l) => l.trackId === track.id) : [];
    el.savedLoopsList.innerHTML = "";
    for (const loop of trackLoops) {
      const chip = document.createElement("div");
      chip.className = `saved-loop-chip tabular${activeLoopId === loop.id ? " active" : ""}`;

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "saved-loop-play";
      playBtn.textContent = loop.memo && loop.memo !== `${formatTime(loop.a)} – ${formatTime(loop.b)}`
        ? `${loop.memo} (${formatTime(loop.a)}–${formatTime(loop.b)})`
        : `${formatTime(loop.a)} – ${formatTime(loop.b)}`;
      playBtn.addEventListener("click", () => {
        abA = loop.a;
        abB = loop.b;
        activeLoopId = loop.id;
        audio.currentTime = abA;
        if (audio.paused) {
          startAudioPlayback();
        } else {
          startAbWatcher();
        }
        renderAbControls();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "saved-loop-del";
      delBtn.textContent = "×";
      delBtn.title = "保存区間を削除";
      delBtn.addEventListener("click", () => {
        state.loops = state.loops.filter((l) => l.id !== loop.id);
        if (activeLoopId === loop.id) activeLoopId = null;
        renderAbControls();
        scheduleSave(true);
      });

      chip.append(playBtn, delBtn);
      el.savedLoopsList.appendChild(chip);
    }
  }

  // Sleep Timer
  function updateSleepTimer(mode) {
    sleepMode = mode;
    clearInterval(sleepIntervalId);
    sleepIntervalId = null;

    if (mode === "off") {
      sleepEndsAt = 0;
      el.sleepCountdown.classList.add("hidden");
      return;
    }

    if (mode === "track") {
      sleepEndsAt = 0;
      el.sleepCountdown.textContent = "終了時停止";
      el.sleepCountdown.classList.remove("hidden");
      return;
    }

    const minutes = Number(mode);
    sleepEndsAt = Date.now() + minutes * 60 * 1000;
    const updateCountdown = () => {
      const remMs = sleepEndsAt - Date.now();
      if (remMs <= 0) {
        audio.pause();
        sleepMode = "off";
        el.sleepSelect.value = "off";
        el.sleepCountdown.classList.add("hidden");
        clearInterval(sleepIntervalId);
        sleepIntervalId = null;
        showNotice("スリープタイマーで再生を停止しました");
        return;
      }
      el.sleepCountdown.textContent = `残り ${formatTime(Math.ceil(remMs / 1000))}`;
      el.sleepCountdown.classList.remove("hidden");
    };
    updateCountdown();
    sleepIntervalId = setInterval(updateCountdown, 1000);
  }

  // Bookmarks
  function addBookmarkAtCurrent() {
    const track = getCurrentTrack();
    if (!track) return;
    const rawTime = isScrubbing ? scrubPreviewTime : audio.currentTime;
    const stamp = Math.max(0, Math.round((rawTime - 1.5) * 10) / 10);

    const bm = {
      id: uid(),
      trackId: track.id,
      time: stamp,
      memo: "",
      createdAt: Date.now(),
    };
    state.bookmarks.unshift(bm);
    activeBookmarkIdForQuickMemo = bm.id;

    el.quickMemoTime.textContent = formatTime(stamp);
    el.quickMemoInput.value = "";
    el.quickMemoBar.classList.remove("hidden");

    renderBookmarks();
    renderScrubberPins();
    renderTrackList();
    scheduleSave(true);
    showNotice(`${formatTime(stamp)} に付箋を追加しました`);
  }

  function hideQuickMemo() {
    activeBookmarkIdForQuickMemo = null;
    el.quickMemoBar.classList.add("hidden");
  }

  function commitQuickMemo() {
    if (!activeBookmarkIdForQuickMemo) return;
    const bm = state.bookmarks.find((b) => b.id === activeBookmarkIdForQuickMemo);
    if (bm) {
      bm.memo = el.quickMemoInput.value.trim();
      renderBookmarks();
      renderScrubberPins();
      scheduleSave(true);
    }
    hideQuickMemo();
  }

  function jumpToBookmark(bm) {
    const track = getTrackById(bm.trackId);
    if (!track) return;
    const current = getCurrentTrack();
    if (current && current.id === track.id) {
      audio.currentTime = clamp(bm.time, 0, getCurrentDuration() || bm.time);
      if (audio.paused) startAudioPlayback();
      updateScrubberUI();
    } else {
      selectTrack(track.id, { autoplay: true, seekTo: bm.time });
    }
  }

  // Scrubber & Pins
  function renderScrubberTicks() {
    const dur = getCurrentDuration();
    el.scrubberTicks.innerHTML = "";
    if (!dur || dur < 120) return;
    const step = 300;
    for (let t = step; t < dur - 30; t += step) {
      const tick = document.createElement("span");
      tick.className = "scrubber-tick";
      tick.style.left = `${(t / dur) * 100}%`;
      el.scrubberTicks.appendChild(tick);
    }
  }

  function renderScrubberPins() {
    const track = getCurrentTrack();
    const dur = getCurrentDuration();
    el.scrubberPins.innerHTML = "";
    if (!track || !dur) return;

    const pins = state.bookmarks.filter((b) => b.trackId === track.id);
    for (const bm of pins) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scrubber-pin";
      btn.style.left = `${clamp((bm.time / dur) * 100, 0, 100)}%`;
      btn.title = `${formatTime(bm.time)}${bm.memo ? ` - ${bm.memo}` : ""}`;
      btn.setAttribute("aria-label", `付箋 ${formatTime(bm.time)}`);
      btn.addEventListener("pointerdown", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToBookmark(bm);
      });
      el.scrubberPins.appendChild(btn);
    }
  }

  function updateScrubberUI() {
    const dur = getCurrentDuration();
    const cur = isScrubbing ? scrubPreviewTime : (audio.currentTime || 0);
    const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;

    el.scrubberFill.style.width = `${pct}%`;
    el.scrubberThumb.style.left = `${pct}%`;
    el.scrubber.setAttribute("aria-valuemax", String(Math.round(dur)));
    el.scrubber.setAttribute("aria-valuenow", String(Math.round(cur)));

    el.timeCurrent.textContent = formatTime(cur);
    el.timeDuration.textContent = formatTime(dur);
    el.timeRemaining.textContent = `残り ${formatTime(Math.max(0, dur - cur))}`;
  }

  function timeFromPointer(clientX) {
    const rect = el.scrubber.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return {
      ratio,
      time: ratio * getCurrentDuration(),
    };
  }

  function setupScrubberEvents() {
    el.scrubber.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      el.scrubber.setPointerCapture(e.pointerId);
      isScrubbing = true;
      el.scrubber.classList.add("is-scrubbing");
      const { ratio, time } = timeFromPointer(e.clientX);
      scrubPreviewTime = time;
      el.scrubberTooltip.textContent = formatTime(time);
      el.scrubberTooltip.style.left = `${ratio * 100}%`;
      el.scrubberTooltip.classList.remove("hidden");
      updateScrubberUI();
    });

    el.scrubber.addEventListener("pointermove", (e) => {
      const { ratio, time } = timeFromPointer(e.clientX);
      el.scrubberTooltip.textContent = formatTime(time);
      el.scrubberTooltip.style.left = `${ratio * 100}%`;
      el.scrubberTooltip.classList.remove("hidden");
      if (isScrubbing) {
        scrubPreviewTime = time;
        updateScrubberUI();
      }
    });

    el.scrubber.addEventListener("pointerleave", () => {
      if (!isScrubbing) {
        el.scrubberTooltip.classList.add("hidden");
      }
    });

    const commitScrub = (e) => {
      if (!isScrubbing) return;
      const { time } = timeFromPointer(e.clientX);
      isScrubbing = false;
      el.scrubber.classList.remove("is-scrubbing");
      el.scrubberTooltip.classList.add("hidden");
      if (Number.isFinite(time)) {
        audio.currentTime = time;
        persistCurrentPosition();
        updateScrubberUI();
        scheduleSave(false);
      }
    };

    el.scrubber.addEventListener("pointerup", commitScrub);
    el.scrubber.addEventListener("pointercancel", () => {
      isScrubbing = false;
      el.scrubber.classList.remove("is-scrubbing");
      el.scrubberTooltip.classList.add("hidden");
      updateScrubberUI();
    });
  }

  // Rendering
  function renderHeader() {
    const total = library.tracks.length;
    if (total === 0) {
      el.albumTitle.textContent = "金のフレーズ 音声プレイヤー";
      el.overallStats.textContent = appMode === "offline"
        ? "音声を取り込むとオフラインで再生できます"
        : "音声ファイルが見つかりません";
      return;
    }

    const completed = library.tracks.filter((t) => getTrackState(t.id).completed).length;
    const totalDur = library.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
    el.albumTitle.textContent = library.album ? `${library.album}` : "金のフレーズ 音声プレイヤー";
    el.overallStats.textContent = `完了 ${completed} / ${total} ・ 総再生時間 ${formatTotalDurationJa(totalDur)}`;
  }

  function renderNowPlaying() {
    const track = getCurrentTrack();
    if (!track) return;
    const tState = getTrackState(track.id);

    el.nowTrackNo.textContent = `${String(track.trackNo).padStart(2, "0")} / ${String(library.tracks.length).padStart(2, "0")}`;
    el.nowSection.textContent = track.section;
    el.nowBadge.textContent = track.badge;
    el.nowTitle.textContent = getDisplayTitle(track);
    el.nowFilename.textContent = track.filename;
    el.nowPlaycount.textContent = `再生回数 ${tState.playCount || 0}周`;

    el.nowCompleteBtn.classList.toggle("is-done", Boolean(tState.completed));
    el.nowCompleteBtn.setAttribute("aria-pressed", String(Boolean(tState.completed)));
    el.nowCompleteBtn.querySelector("span").textContent = tState.completed ? "完了済み" : "未完了";

    const isPlaying = !audio.paused;
    el.playPauseBtn.classList.toggle("is-playing", isPlaying);
    el.playPauseBtn.setAttribute("aria-label", isPlaying ? "一時停止" : "再生");

    el.playModeSelect.value = state.playMode;
    document.title = `${isPlaying ? "▶ " : ""}${getDisplayTitle(track)} | 金のフレーズ`;
  }

  function renderTrackList() {
    const current = getCurrentTrack();
    const filtered = getFilteredTracks();
    el.tabTracksCount.textContent = String(library.tracks.length);

    el.filterChips.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.filter === state.filter);
    });

    el.trackList.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "条件に一致するトラックがありません。";
      el.trackList.appendChild(empty);
      return;
    }

    for (const track of filtered) {
      const tState = getTrackState(track.id);
      const isActive = current && current.id === track.id;
      const bmCount = state.bookmarks.filter((b) => b.trackId === track.id).length;
      const pos = isActive && Number.isFinite(audio.currentTime) && audio.getAttribute("data-track-id") === track.id
        ? audio.currentTime
        : (tState.position || 0);
      const dur = track.duration || 0;
      const pct = dur > 0 ? clamp((pos / dur) * 100, 0, 100) : 0;

      const row = document.createElement("div");
      row.className = `track-row${isActive ? " is-active" : ""}`;
      row.dataset.trackId = track.id;

      const numBtn = document.createElement("button");
      numBtn.type = "button";
      numBtn.className = "track-num-btn tabular";
      numBtn.textContent = isActive && !audio.paused ? "▶" : String(track.trackNo).padStart(2, "0");
      numBtn.title = "再生";
      numBtn.addEventListener("click", () => {
        if (isActive) {
          togglePlayPause();
        } else {
          selectTrack(track.id, { autoplay: true });
        }
      });

      const main = document.createElement("div");
      main.className = "track-main";
      main.addEventListener("click", (e) => {
        if (e.target.closest(".track-edit-btn") || e.target.closest(".track-title-input")) return;
        if (isActive) {
          togglePlayPause();
        } else {
          selectTrack(track.id, { autoplay: true });
        }
      });

      const top = document.createElement("div");
      top.className = "track-top";

      const levelBadge = document.createElement("span");
      levelBadge.className = "track-level";
      levelBadge.textContent = track.level === "補足" ? track.section : track.level;

      const titleWrap = document.createElement("div");
      titleWrap.className = "track-title-wrap";

      if (editingTrackId === track.id) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "track-title-input";
        input.value = getDisplayTitle(track);
        input.maxLength = 80;
        const commitEdit = () => {
          const val = input.value.trim();
          tState.customTitle = val === track.title ? "" : val;
          editingTrackId = null;
          renderNowPlaying();
          renderTrackList();
          scheduleSave(true);
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") commitEdit();
          if (e.key === "Escape") {
            editingTrackId = null;
            renderTrackList();
          }
        });
        input.addEventListener("blur", commitEdit);
        titleWrap.appendChild(input);
        setTimeout(() => input.focus(), 0);
      } else {
        const titleEl = document.createElement("span");
        titleEl.className = "track-title";
        titleEl.textContent = getDisplayTitle(track);

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "track-edit-btn";
        editBtn.title = "タイトルを編集";
        editBtn.setAttribute("aria-label", "タイトルを編集");
        editBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`;
        editBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          editingTrackId = track.id;
          renderTrackList();
        });
        titleWrap.append(titleEl, editBtn);
      }

      top.append(levelBadge, titleWrap);

      const meta = document.createElement("div");
      meta.className = "track-meta tabular";

      const miniBar = document.createElement("div");
      miniBar.className = "mini-progress";
      const miniFill = document.createElement("div");
      miniFill.className = "mini-progress-fill";
      miniFill.style.width = `${pct}%`;
      miniBar.appendChild(miniFill);

      const timeSpan = document.createElement("span");
      timeSpan.textContent = pos > 0 ? `${formatTime(pos)} / ${formatTime(dur)}` : formatTime(dur);

      const countSpan = document.createElement("span");
      countSpan.textContent = `${tState.playCount || 0}周`;

      meta.append(miniBar, timeSpan, countSpan);
      if (bmCount > 0) {
        const bmSpan = document.createElement("span");
        bmSpan.textContent = `付箋 ${bmCount}`;
        meta.appendChild(bmSpan);
      }

      main.append(top, meta);

      const actions = document.createElement("div");
      actions.className = "track-actions";

      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = `done-toggle${tState.completed ? " is-done" : ""}`;
      doneBtn.title = tState.completed ? "未完了に戻す" : "完了にする";
      doneBtn.setAttribute("aria-label", doneBtn.title);
      doneBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
      doneBtn.addEventListener("click", () => {
        tState.completed = !tState.completed;
        renderHeader();
        renderNowPlaying();
        renderTrackList();
        scheduleSave(true);
      });

      actions.appendChild(doneBtn);
      row.append(numBtn, main, actions);
      el.trackList.appendChild(row);
    }
  }

  function renderBookmarks() {
    el.tabBookmarksCount.textContent = String(state.bookmarks.length);
    el.bookmarkScopeGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === state.bookmarkScope);
    });

    const current = getCurrentTrack();
    const list = state.bookmarkScope === "current" && current
      ? state.bookmarks.filter((b) => b.trackId === current.id)
      : state.bookmarks;

    el.bookmarkList.innerHTML = "";
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "付箋メモはまだありません。再生中に「いまの位置に付箋」（Mキー）で記録できます。";
      el.bookmarkList.appendChild(empty);
      return;
    }

    for (const bm of list) {
      const track = getTrackById(bm.trackId);
      const row = document.createElement("div");
      row.className = "bookmark-row";

      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "bookmark-jump tabular";
      jumpBtn.textContent = formatTime(bm.time);
      jumpBtn.title = "この位置から再生";
      jumpBtn.addEventListener("click", () => jumpToBookmark(bm));

      const body = document.createElement("div");
      body.className = "bookmark-body";

      const label = document.createElement("div");
      label.className = "bookmark-track-label tabular";
      label.textContent = track
        ? `${String(track.trackNo).padStart(2, "0")}. ${getDisplayTitle(track)}`
        : bm.trackId;

      const memoInput = document.createElement("input");
      memoInput.type = "text";
      memoInput.className = "bookmark-memo-input";
      memoInput.value = bm.memo || "";
      memoInput.placeholder = "単語やメモを入力...";
      memoInput.maxLength = 120;
      memoInput.addEventListener("change", () => {
        bm.memo = memoInput.value.trim();
        renderScrubberPins();
        scheduleSave(true);
      });

      body.append(label, memoInput);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "bookmark-del";
      delBtn.textContent = "×";
      delBtn.title = "付箋を削除";
      delBtn.addEventListener("click", () => {
        state.bookmarks = state.bookmarks.filter((b) => b.id !== bm.id);
        renderBookmarks();
        renderScrubberPins();
        renderTrackList();
        scheduleSave(true);
      });

      row.append(jumpBtn, body, delBtn);
      el.bookmarkList.appendChild(row);
    }
  }

  function renderAll() {
    renderHeader();
    renderNowPlaying();
    renderScrubberTicks();
    renderScrubberPins();
    updateScrubberUI();
    renderAbControls();
    renderTrackList();
    renderBookmarks();
    renderSettings();
  }

  function showImportView(show) {
    el.importView.classList.toggle("hidden", !show);
    el.workspaceMain.classList.toggle("hidden", show);
    el.iosHomeTip.classList.toggle("hidden", !(isIOS && !isStandalone));
  }

  // Media Session API
  function updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const track = getCurrentTrack();
    if (!track) return;

    let artwork = [];
    if (appMode === "server" && library.hasCover) {
      artwork = [{ src: new URL("./api/cover", window.location.href).href, sizes: "512x512", type: "image/jpeg" }];
    } else if (appMode === "offline" && coverDataUrl) {
      artwork = [{ src: coverDataUrl, sizes: "512x512", type: "image/jpeg" }];
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: getDisplayTitle(track),
      artist: library.artist || "TEX加藤",
      album: library.album || "金のフレーズ",
      artwork,
    });
  }

  function registerMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;
    const safeSet = (action, fn) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch (_) {}
    };
    safeSet("play", () => togglePlayPause());
    safeSet("pause", () => audio.pause());
    safeSet("previoustrack", () => stepTrack(-1));
    safeSet("nexttrack", () => stepTrack(1));
    safeSet("seekbackward", (d) => seekRelative(-(d && d.seekOffset ? d.seekOffset : 5)));
    safeSet("seekforward", (d) => seekRelative(d && d.seekOffset ? d.seekOffset : 5));
    safeSet("seekto", (d) => {
      if (d && Number.isFinite(d.seekTime)) {
        audio.currentTime = clamp(d.seekTime, 0, getCurrentDuration() || d.seekTime);
        updateScrubberUI();
      }
    });
  }

  // Offline File / ZIP Import Handling
  async function handleOfflineFileSelection(fileList) {
    if (isImporting || !fileList || fileList.length === 0) return;
    if (!window.OfflineStore) return;

    isImporting = true;
    showImportView(true);
    el.offlineImportBtn.disabled = true;
    el.importErrorText.classList.add("hidden");
    el.importProgressWrap.classList.remove("hidden");
    el.importProgressBar.style.width = "0%";
    el.importProgressText.textContent = "ファイルを解析しています...";

    try {
      const result = await window.OfflineStore.importFiles(fileList, ({ current, total, filename }) => {
        const pct = total > 0 ? Math.round((current / total) * 100) : 0;
        el.importProgressBar.style.width = `${pct}%`;
        el.importProgressText.textContent = `保存中 (${current} / ${total}): ${filename}`;
      });

      clearAudioUrls();
      audio.removeAttribute("data-track-id");
      audio.removeAttribute("src");

      library = await window.OfflineStore.loadLibrary();
      applyCoverAssets();

      el.importProgressWrap.classList.add("hidden");
      if (library.tracks.length > 0) {
        showImportView(false);
        const target = getTrackById(state.currentTrackId) || library.tracks[0];
        await selectTrack(target.id, { autoplay: false });
        showNotice(`${result.count}曲を取り込みました（オフライン再生可能）`, 3500);
      } else {
        renderHeader();
        renderSettings();
      }
    } catch (err) {
      el.importProgressWrap.classList.add("hidden");
      el.importErrorText.textContent = err && err.message ? err.message : "取り込みに失敗しました。";
      el.importErrorText.classList.remove("hidden");
      if (library.tracks.length > 0) {
        showImportView(false);
        showNotice(el.importErrorText.textContent, 4000);
      }
    } finally {
      isImporting = false;
      el.offlineImportBtn.disabled = false;
      el.offlineFileInput.value = "";
    }
  }

  // Audio Element Events
  function bindAudioEvents() {
    audio.addEventListener("loadedmetadata", () => {
      const track = getCurrentTrack();
      if (track && Number.isFinite(audio.duration) && audio.duration > 0) {
        track.duration = Math.round(audio.duration * 100) / 100;
      }
      applyPlaybackRate(state.playbackRate);
      if (pendingSeekTime !== null) {
        const target = clamp(pendingSeekTime, 0, getCurrentDuration() || pendingSeekTime);
        pendingSeekTime = null;
        audio.currentTime = target;
      }
      renderScrubberTicks();
      renderScrubberPins();
      renderAbControls();
      updateScrubberUI();
      renderTrackList();
    });

    audio.addEventListener("play", () => {
      applyPlaybackRate(state.playbackRate);
      renderNowPlaying();
      renderTrackList();
      startAbWatcher();
      const cur = getCurrentTrack();
      if (cur && appMode === "offline") {
        preloadNextTrack(getNextTrackForAutoAdvance(cur));
      }
    });

    audio.addEventListener("pause", () => {
      lastPausedAt = Date.now();
      stopAbWatcher();
      persistCurrentPosition();
      renderNowPlaying();
      renderTrackList();
      scheduleSave(true);
    });

    audio.addEventListener("timeupdate", () => {
      if (!isScrubbing) {
        updateScrubberUI();
      }
      const now = Date.now();
      if (now - lastSaveTick >= 2000) {
        lastSaveTick = now;
        persistCurrentPosition();
        scheduleSave(false);
      }
    });

    audio.addEventListener("seeked", () => {
      persistCurrentPosition();
      updateScrubberUI();
      scheduleSave(false);
    });

    audio.addEventListener("ended", () => {
      stopAbWatcher();
      const track = getCurrentTrack();
      if (track) {
        const tState = getTrackState(track.id);
        tState.playCount = (tState.playCount || 0) + 1;
        tState.completed = true;
        tState.position = 0;
      }
      scheduleSave(true);

      if (sleepMode === "track") {
        sleepMode = "off";
        el.sleepSelect.value = "off";
        el.sleepCountdown.classList.add("hidden");
        renderHeader();
        renderNowPlaying();
        renderTrackList();
        showNotice("トラック終了に伴い停止しました");
        return;
      }

      if (state.playMode === "repeat-one") {
        audio.currentTime = abA !== null ? abA : 0;
        startAudioPlayback();
        renderAll();
        return;
      }

      if (state.playMode === "stop-after") {
        renderAll();
        return;
      }

      const nextTrack = getNextTrackForAutoAdvance(track);
      if (nextTrack) {
        if (appMode === "offline" && preloadedNext && preloadedNext.trackId === nextTrack.id) {
          // Synchronous URL swap & play for reliable iOS lock-screen auto-advance
          clearAbLoop(false);
          state.currentTrackId = nextTrack.id;
          getTrackState(nextTrack.id).position = 0;
          const nextUrl = preloadedNext.url;
          preloadedNext = null;
          if (currentBlobUrl && currentBlobUrl !== nextUrl) {
            URL.revokeObjectURL(currentBlobUrl);
          }
          currentBlobUrl = nextUrl;
          pendingSeekTime = 0;
          audio.setAttribute("data-track-id", nextTrack.id);
          audio.src = currentBlobUrl;
          audio.load();
          applyPlaybackRate(state.playbackRate);
          startAudioPlayback();
          hideQuickMemo();
          updateMediaSession();
          renderAll();
          preloadNextTrack(getNextTrackForAutoAdvance(nextTrack));
          scheduleSave(false);
        } else {
          selectTrack(nextTrack.id, { autoplay: true, seekTo: 0 });
        }
      } else {
        renderAll();
      }
    });

    audio.addEventListener("error", () => {
      if (audio.getAttribute("src")) {
        showNotice("音声の読み込みに失敗しました。", 4000);
      }
    });
  }

  // UI & Keyboard Bindings
  function bindUIEvents() {
    el.themeToggle.addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
      scheduleSave(true);
    });

    el.shortcutBtn.addEventListener("click", () => {
      el.shortcutModal.classList.remove("hidden");
    });
    el.shortcutClose.addEventListener("click", () => {
      el.shortcutModal.classList.add("hidden");
    });
    el.shortcutModal.addEventListener("click", (e) => {
      if (e.target === el.shortcutModal) el.shortcutModal.classList.add("hidden");
    });

    el.settingsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const opening = el.settingsPopover.classList.contains("hidden");
      el.settingsPopover.classList.toggle("hidden", !opening);
      el.settingsBtn.setAttribute("aria-expanded", String(opening));
    });
    el.settingsPopover.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => {
      el.settingsPopover.classList.add("hidden");
      el.settingsBtn.setAttribute("aria-expanded", "false");
    });

    el.resumeOffsetGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-offset]");
      if (!btn) return;
      state.resumeOffsetSec = Number(btn.dataset.offset);
      renderSettings();
      scheduleSave(true);
    });

    el.offlineImportBtn.addEventListener("click", () => {
      el.offlineFileInput.click();
    });
    el.settingsReimportBtn.addEventListener("click", () => {
      el.settingsPopover.classList.add("hidden");
      el.settingsBtn.setAttribute("aria-expanded", "false");
      el.offlineFileInput.click();
    });
    el.offlineFileInput.addEventListener("change", () => {
      handleOfflineFileSelection(el.offlineFileInput.files);
    });

    el.clearOfflineBtn.addEventListener("click", async () => {
      if (!window.OfflineStore) return;
      const ok = window.confirm("スマホ内に保存された音声ファイルをすべて削除しますか？（付箋メモや再生位置は残ります）");
      if (!ok) return;
      audio.pause();
      clearAudioUrls();
      audio.removeAttribute("data-track-id");
      audio.removeAttribute("src");
      await window.OfflineStore.clearAll();
      library = await window.OfflineStore.loadLibrary();
      applyCoverAssets();
      renderHeader();
      renderSettings();
      showImportView(true);
      el.settingsPopover.classList.add("hidden");
    });

    el.exportStateBtn.addEventListener("click", () => {
      persistCurrentPosition();
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lr-gold-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    el.importStateBtn.addEventListener("click", () => el.importStateInput.click());
    el.importStateInput.addEventListener("change", async () => {
      const file = el.importStateInput.files && el.importStateInput.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        state = mergeState(parsed);
        applyTheme(state.theme);
        applyPlaybackRate(state.playbackRate);
        applyVolume();
        const target = getTrackById(state.currentTrackId) || library.tracks[0];
        if (target) selectTrack(target.id, { autoplay: false });
        scheduleSave(true);
        showNotice("学習データを読み込みました");
      } catch (_) {
        showNotice("JSONファイルの読み込みに失敗しました", 3500);
      }
      el.importStateInput.value = "";
    });

    el.playPauseBtn.addEventListener("click", togglePlayPause);
    el.prevTrackBtn.addEventListener("click", () => stepTrack(-1));
    el.nextTrackBtn.addEventListener("click", () => stepTrack(1));
    el.skipBack10.addEventListener("click", () => seekRelative(-10));
    el.skipBack3.addEventListener("click", () => seekRelative(-3));
    el.skipFwd5.addEventListener("click", () => seekRelative(5));
    el.skipFwd10.addEventListener("click", () => seekRelative(10));
    el.restartBtn.addEventListener("click", () => {
      audio.currentTime = 0;
      persistCurrentPosition();
      updateScrubberUI();
      if (audio.paused) startAudioPlayback();
      scheduleSave(false);
    });

    el.nowCompleteBtn.addEventListener("click", () => {
      const track = getCurrentTrack();
      if (!track) return;
      const tState = getTrackState(track.id);
      tState.completed = !tState.completed;
      renderHeader();
      renderNowPlaying();
      renderTrackList();
      scheduleSave(true);
    });

    el.muteBtn.addEventListener("click", () => {
      state.muted = !state.muted;
      applyVolume();
      scheduleSave(true);
    });
    el.volumeSlider.addEventListener("input", () => {
      const val = Number(el.volumeSlider.value);
      state.volume = val;
      state.muted = val === 0;
      applyVolume();
      scheduleSave(false);
    });

    el.addBookmarkBtn.addEventListener("click", addBookmarkAtCurrent);
    el.quickMemoSave.addEventListener("click", commitQuickMemo);
    el.quickMemoClose.addEventListener("click", hideQuickMemo);
    el.quickMemoInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") commitQuickMemo();
      if (e.key === "Escape") hideQuickMemo();
    });

    el.speedDown.addEventListener("click", () => {
      applyPlaybackRate(state.playbackRate - 0.05);
      scheduleSave(true);
    });
    el.speedUp.addEventListener("click", () => {
      applyPlaybackRate(state.playbackRate + 0.05);
      scheduleSave(true);
    });
    el.speedPresets.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-speed]");
      if (!btn) return;
      applyPlaybackRate(Number(btn.dataset.speed));
      scheduleSave(true);
    });

    el.abSetA.addEventListener("click", () => setAbPoint("a"));
    el.abSetB.addEventListener("click", () => setAbPoint("b"));
    el.abClear.addEventListener("click", () => clearAbLoop(true));
    el.abSaveClip.addEventListener("click", saveCurrentAbLoop);
    el.abAdjustRow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ab-adj]");
      if (!btn) return;
      adjustAbPoint(btn.dataset.abAdj, Number(btn.dataset.delta));
    });

    el.playModeSelect.addEventListener("change", () => {
      state.playMode = el.playModeSelect.value;
      if (appMode === "offline") {
        preloadNextTrack(getNextTrackForAutoAdvance(getCurrentTrack()));
      }
      scheduleSave(true);
    });
    el.sleepSelect.addEventListener("change", () => {
      updateSleepTimer(el.sleepSelect.value);
    });

    // Right panel tabs
    const switchTab = (tab) => {
      const isTracks = tab === "tracks";
      el.tabTracks.classList.toggle("active", isTracks);
      el.tabBookmarks.classList.toggle("active", !isTracks);
      el.tabTracks.setAttribute("aria-selected", String(isTracks));
      el.tabBookmarks.setAttribute("aria-selected", String(!isTracks));
      el.viewTracks.classList.toggle("hidden", !isTracks);
      el.viewBookmarks.classList.toggle("hidden", isTracks);
    };
    el.tabTracks.addEventListener("click", () => switchTab("tracks"));
    el.tabBookmarks.addEventListener("click", () => switchTab("bookmarks"));

    el.filterChips.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-filter]");
      if (!chip) return;
      state.filter = chip.dataset.filter;
      renderTrackList();
      if (appMode === "offline") {
        preloadNextTrack(getNextTrackForAutoAdvance(getCurrentTrack()));
      }
      scheduleSave(false);
    });

    el.bookmarkScopeGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-scope]");
      if (!btn) return;
      state.bookmarkScope = btn.dataset.scope;
      renderBookmarks();
      scheduleSave(false);
    });

    // Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      const target = e.target;
      const inInput = target && (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable
      );

      if (e.key === "Escape") {
        el.shortcutModal.classList.add("hidden");
        el.settingsPopover.classList.add("hidden");
        hideQuickMemo();
        return;
      }

      if (inInput) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          togglePlayPause();
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekRelative(e.shiftKey ? -3 : -5);
          break;
        case "ArrowRight":
          e.preventDefault();
          seekRelative(e.shiftKey ? 3 : 5);
          break;
        case "j":
        case "J":
          e.preventDefault();
          seekRelative(-10);
          break;
        case "l":
        case "L":
          e.preventDefault();
          seekRelative(10);
          break;
        case "n":
        case "N":
          e.preventDefault();
          stepTrack(1);
          break;
        case "p":
        case "P":
          e.preventDefault();
          stepTrack(-1);
          break;
        case "[":
          e.preventDefault();
          setAbPoint("a");
          break;
        case "]":
          e.preventDefault();
          setAbPoint("b");
          break;
        case "\\":
          e.preventDefault();
          clearAbLoop(true);
          break;
        case "m":
        case "M":
          e.preventDefault();
          addBookmarkAtCurrent();
          break;
        case ",":
          e.preventDefault();
          applyPlaybackRate(state.playbackRate - 0.05);
          scheduleSave(true);
          break;
        case ".":
          e.preventDefault();
          applyPlaybackRate(state.playbackRate + 0.05);
          scheduleSave(true);
          break;
        case "r":
        case "R": {
          e.preventDefault();
          const modes = ["continuous", "repeat-one", "repeat-all", "stop-after"];
          const next = modes[(modes.indexOf(state.playMode) + 1) % modes.length];
          state.playMode = next;
          el.playModeSelect.value = next;
          scheduleSave(true);
          const labels = {
            continuous: "連続再生",
            "repeat-one": "1曲リピート",
            "repeat-all": "全曲リピート",
            "stop-after": "1曲で停止",
          };
          showNotice(`再生順: ${labels[next]}`);
          break;
        }
        case "0":
          e.preventDefault();
          audio.currentTime = 0;
          persistCurrentPosition();
          updateScrubberUI();
          break;
        case "ArrowUp":
          e.preventDefault();
          state.volume = clamp(state.volume + 0.05, 0, 1);
          state.muted = false;
          applyVolume();
          scheduleSave(false);
          break;
        case "ArrowDown":
          e.preventDefault();
          state.volume = clamp(state.volume - 0.05, 0, 1);
          state.muted = state.volume === 0;
          applyVolume();
          scheduleSave(false);
          break;
        case "?":
          e.preventDefault();
          el.shortcutModal.classList.toggle("hidden");
          break;
        default:
          break;
      }
    });

    window.addEventListener("pagehide", () => {
      persistCurrentPosition();
      saveStateNow(true);
    });
  }

  async function probeServerLibrary() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const res = await fetch("./api/library", { signal: ctrl.signal, cache: "no-store" });
      clearTimeout(timer);
      const ct = res.headers.get("content-type") || "";
      if (!res.ok || !ct.includes("application/json")) return null;
      const data = await res.json();
      if (!data || !Array.isArray(data.tracks)) return null;
      return data;
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  // Initialization
  async function init() {
    if (isIOS) {
      el.volumeWrap.classList.add("hidden");
    }

    setupScrubberEvents();
    bindAudioEvents();
    bindUIEvents();
    registerMediaSessionHandlers();

    let localState = {};
    try {
      localState = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) || "{}");
    } catch (_) {}

    const serverLib = await probeServerLibrary();
    if (serverLib) {
      appMode = "server";
      library = serverLib;
      let serverState = {};
      try {
        const stateRes = await fetch("./api/state", { cache: "no-store" });
        if (stateRes.ok) serverState = await stateRes.json();
      } catch (_) {}
      const hasServerData = serverState && Object.keys(serverState).length > 0;
      state = mergeState(hasServerData ? serverState : localState);
    } else {
      appMode = "offline";
      state = mergeState(localState);
      if (window.OfflineStore) {
        try {
          library = await window.OfflineStore.loadLibrary();
        } catch (err) {
          showNotice(err && err.message ? err.message : "オフラインデータの読み込みに失敗しました", 5000);
        }
      }
    }

    applyCoverAssets();
    applyTheme(state.theme);
    applyPlaybackRate(state.playbackRate);
    applyVolume();

    if (library.tracks.length > 0) {
      showImportView(false);
      const initialTrack = getTrackById(state.currentTrackId) || library.tracks[0];
      await selectTrack(initialTrack.id, { autoplay: false });
    } else if (appMode === "offline") {
      renderHeader();
      renderSettings();
      showImportView(true);
    } else {
      renderHeader();
      renderSettings();
      showImportView(false);
      renderTrackList();
    }
  }

  init();
})();
