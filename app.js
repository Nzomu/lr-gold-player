(() => {
  "use strict";

  const LOCAL_STORAGE_KEY = "lr_gold_player_state_v1";

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  function canUseSwAudio() {
    return Boolean("serviceWorker" in navigator && navigator.serviceWorker.controller);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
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
    vocabStatus: {}, // { [itemId]: { status: "known" | "review", seen, wrong, updatedAt } }
    vocabEdits: {}, // { [itemId]: { en, ja, phraseEn, phraseJa } }
    quizPrefs: {
      subview: "test",
      scope: "all",
      statusFilter: "todo",
      direction: "en2ja",
      autoPlay: true,
      hidePromptText: false,
      shuffle: false,
    },
  });

  let appMode = "offline"; // "server" | "offline"
  let library = { album: "", artist: "", hasCover: false, coverBlob: null, tracks: [] };
  let vocabData = null; // { version, tracks, items }
  let state = defaultState();

  // Ephemeral runtime playback state
  let pendingSeekTime = null;
  let pendingClipEnd = null;
  let pendingClipOnDone = null;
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

  // Memory Check (Quiz) & Clip Playback runtime
  let activeClipEnd = null;
  let clipRafId = null;
  let clipPlaySeq = 0;
  let weakDrillActive = false;
  let weakDrillTimer = null;
  let quizQueue = [];
  let quizIdx = 0;
  let quizRevealed = false;
  let quizUndoStack = [];
  let quizListLimit = 80;
  let activeTabName = "tracks";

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
    settingsVocabImportBtn: document.getElementById("settings-vocab-import-btn"),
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
    mobileModeBar: document.getElementById("mobile-mode-bar"),
    mobileModePlayer: document.getElementById("mobile-mode-player"),
    mobileModeQuiz: document.getElementById("mobile-mode-quiz"),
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
    tabQuiz: document.getElementById("tab-quiz"),
    tabTracksCount: document.getElementById("tab-tracks-count"),
    tabBookmarksCount: document.getElementById("tab-bookmarks-count"),
    tabQuizBadge: document.getElementById("tab-quiz-badge"),
    viewTracks: document.getElementById("view-tracks"),
    viewBookmarks: document.getElementById("view-bookmarks"),
    viewQuiz: document.getElementById("view-quiz"),
    filterChips: document.getElementById("filter-chips"),
    trackList: document.getElementById("track-list"),
    bookmarkScopeGroup: document.getElementById("bookmark-scope-group"),
    bookmarkList: document.getElementById("bookmark-list"),

    vocabFileInput: document.getElementById("vocab-file-input"),
    quizEmptyVocab: document.getElementById("quiz-empty-vocab"),
    quizVocabImportBtn: document.getElementById("quiz-vocab-import-btn"),
    quizWorkspace: document.getElementById("quiz-workspace"),
    quizMasteryText: document.getElementById("quiz-mastery-text"),
    quizCountsSub: document.getElementById("quiz-counts-sub"),
    quizMasteryFill: document.getElementById("quiz-mastery-fill"),
    quizSubviewGroup: document.getElementById("quiz-subview-group"),
    quizScopeSelect: document.getElementById("quiz-scope-select"),
    quizStatusSelect: document.getElementById("quiz-status-select"),
    quizTestPane: document.getElementById("quiz-test-pane"),
    quizDirectionGroup: document.getElementById("quiz-direction-group"),
    quizToggleAutoplay: document.getElementById("quiz-toggle-autoplay"),
    quizToggleHide: document.getElementById("quiz-toggle-hide"),
    quizToggleShuffle: document.getElementById("quiz-toggle-shuffle"),
    quizQueuePos: document.getElementById("quiz-queue-pos"),
    quizWeakDrillBtn: document.getElementById("quiz-weak-drill-btn"),
    quizCard: document.getElementById("quiz-card"),
    quizCardNo: document.getElementById("quiz-card-no"),
    quizCardSection: document.getElementById("quiz-card-section"),
    quizCardStatus: document.getElementById("quiz-card-status"),
    quizCardEditBtn: document.getElementById("quiz-card-edit-btn"),
    quizEditForm: document.getElementById("quiz-edit-form"),
    quizEditEn: document.getElementById("quiz-edit-en"),
    quizEditJa: document.getElementById("quiz-edit-ja"),
    quizEditPhraseEn: document.getElementById("quiz-edit-phrase-en"),
    quizEditSave: document.getElementById("quiz-edit-save"),
    quizEditCancel: document.getElementById("quiz-edit-cancel"),
    quizPromptBox: document.getElementById("quiz-prompt-box"),
    quizPromptMain: document.getElementById("quiz-prompt-main"),
    quizPromptSub: document.getElementById("quiz-prompt-sub"),
    quizRevealWrap: document.getElementById("quiz-reveal-wrap"),
    quizRevealBtn: document.getElementById("quiz-reveal-btn"),
    quizAnswerBox: document.getElementById("quiz-answer-box"),
    quizAnswerMain: document.getElementById("quiz-answer-main"),
    quizAnswerSub: document.getElementById("quiz-answer-sub"),
    quizUndoBtn: document.getElementById("quiz-undo-btn"),
    quizReplayBtn: document.getElementById("quiz-replay-btn"),
    quizPhraseBtn: document.getElementById("quiz-phrase-btn"),
    quizMarkReviewBtn: document.getElementById("quiz-mark-review-btn"),
    quizMarkKnownBtn: document.getElementById("quiz-mark-known-btn"),
    quizDoneEmpty: document.getElementById("quiz-done-empty"),
    quizDoneMsg: document.getElementById("quiz-done-msg"),
    quizResetFilterBtn: document.getElementById("quiz-reset-filter-btn"),
    quizListPane: document.getElementById("quiz-list-pane"),
    quizSearchInput: document.getElementById("quiz-search-input"),
    quizListCount: document.getElementById("quiz-list-count"),
    quizWordList: document.getElementById("quiz-word-list"),
    quizListMoreWrap: document.getElementById("quiz-list-more-wrap"),
    quizListMore: document.getElementById("quiz-list-more"),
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
      vocabStatus: raw.vocabStatus && typeof raw.vocabStatus === "object" ? raw.vocabStatus : {},
      vocabEdits: raw.vocabEdits && typeof raw.vocabEdits === "object" ? raw.vocabEdits : {},
      quizPrefs: {
        ...base.quizPrefs,
        ...(raw.quizPrefs && typeof raw.quizPrefs === "object" ? raw.quizPrefs : {}),
      },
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
    if (isIOS) {
      audio.muted = false;
      audio.volume = 1;
      return;
    }
    audio.volume = clamp(state.volume, 0, 1);
    audio.muted = state.muted;
    el.volumeSlider.value = String(state.muted ? 0 : state.volume);
    el.muteBtn.classList.toggle("is-muted", state.muted || state.volume === 0);
  }

  function startAudioPlayback() {
    lastPausedAt = 0;
    if (isIOS) {
      audio.muted = false;
      audio.volume = 1;
    }
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(async (err) => {
        if (err && err.name === "AbortError") return;
        const src = audio.getAttribute("src") || "";
        const cur = getCurrentTrack();
        if (
          appMode === "offline" &&
          src.includes("/local-audio/") &&
          cur &&
          window.OfflineStore &&
          err &&
          err.name === "NotSupportedError"
        ) {
          try {
            const blob = await window.OfflineStore.getTrackBlob(cur.id);
            if (blob) {
              if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
              currentBlobUrl = URL.createObjectURL(blob);
              pendingSeekTime = getTrackState(cur.id).position || 0;
              audio.setAttribute("data-track-id", cur.id);
              audio.src = currentBlobUrl;
              applyPlaybackRate(state.playbackRate);
              await audio.play();
              return;
            }
          } catch (_) {}
        }
        console.error("Audio play failed:", err);
        const code = err && err.name ? err.name : "Error";
        showNotice(`再生できませんでした（${code}）。もう一度再生ボタンを押すか、設定から音声を再取り込みしてください。`, 5000);
      });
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

    const sameTrackId = audio.getAttribute("data-track-id") === nextTrack.id;
    const useSw = appMode === "offline" && canUseSwAudio();
    const expectedSwSrc = `./local-audio/${encodeURIComponent(nextTrack.filename)}`;
    const sameSrc = sameTrackId && (
      appMode === "server" ||
      (useSw && (audio.getAttribute("src") || "").includes("/local-audio/")) ||
      (!useSw && currentBlobUrl && audio.getAttribute("src") === currentBlobUrl)
    );
    const seq = ++loadRequestSeq;

    if (!sameSrc) {
      pendingSeekTime = targetPos;
      if (appMode === "server" || useSw) {
        if (useSw) clearAudioUrls();
        audio.setAttribute("data-track-id", nextTrack.id);
        audio.src = appMode === "server" ? nextTrack.url : expectedSwSrc;
        applyPlaybackRate(state.playbackRate);
        if (autoplay) {
          startAudioPlayback();
        } else {
          audio.load();
        }
      } else {
        // Fallback when Service Worker is not yet controlling the page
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
        applyPlaybackRate(state.playbackRate);
        if (autoplay) {
          startAudioPlayback();
        } else {
          audio.load();
        }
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
      stopWeakDrill();
      stopClipWatcher();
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
        stopWeakDrill();
        stopClipWatcher();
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
        stopWeakDrill();
        stopClipWatcher();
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
    renderQuizAll();
  }

  function showImportView(show) {
    el.importView.classList.toggle("hidden", !show);
    el.workspaceMain.classList.toggle("hidden", show);
    el.mobileModeBar.classList.toggle("hidden", show);
    el.iosHomeTip.classList.toggle("hidden", !(isIOS && !isStandalone));
  }

  // --- Memory Check (Quiz) & Clip Playback ---

  function stopClipWatcher() {
    if (clipRafId !== null) {
      cancelAnimationFrame(clipRafId);
      clipRafId = null;
    }
    activeClipEnd = null;
    pendingClipEnd = null;
    pendingClipOnDone = null;
  }

  function stopWeakDrill() {
    weakDrillActive = false;
    clearTimeout(weakDrillTimer);
    weakDrillTimer = null;
    stopClipWatcher();
    if (el.quizWeakDrillBtn) {
      el.quizWeakDrillBtn.classList.remove("is-active");
      el.quizWeakDrillBtn.textContent = "「まだ」だけ連続再生";
    }
  }

  function startClipWatcher(endTime, onDone) {
    stopClipWatcher();
    activeClipEnd = endTime;
    const mySeq = clipPlaySeq;
    const tick = () => {
      if (mySeq !== clipPlaySeq || activeClipEnd === null) return;
      if (!audio.paused && audio.currentTime >= activeClipEnd) {
        audio.pause();
        stopClipWatcher();
        if (onDone) onDone();
        return;
      }
      if (!audio.paused) {
        clipRafId = requestAnimationFrame(tick);
      }
    };
    clipRafId = requestAnimationFrame(tick);
  }

  function getClipBounds(item, mode) {
    const start = Number(item.start) || 0;
    const end = Number(item.end) || (start + 4);
    if (mode === "full") return [start, end];
    const dir = state.quizPrefs.direction;
    const effective = mode === "prompt" ? (dir === "ja2en" ? "ja" : "en")
      : mode === "answer" ? (dir === "ja2en" ? "en" : "ja")
      : mode;

    if (effective === "ja" && Number(item.jaEnd) > Number(item.jaStart)) {
      return [Math.max(0, item.jaStart - 0.06), item.jaEnd + 0.12];
    }
    if (effective === "en" && Number(item.enEnd) > Number(item.enStart)) {
      return [Math.max(0, item.enStart - 0.06), item.enEnd + 0.14];
    }
    return [start, end];
  }

  async function playVocabClip(item, mode = "prompt", onDone = null) {
    if (!item) return;
    const track = getTrackById(item.trackId);
    if (!track) {
      showNotice("この単語の音声トラックが見つかりません", 3000);
      return;
    }

    const mySeq = ++clipPlaySeq;
    stopClipWatcher();
    const [clipStart, clipEnd] = getClipBounds(item, mode);

    const isSameTrack = audio.getAttribute("data-track-id") === item.trackId && audio.readyState >= 1;
    if (isSameTrack) {
      audio.currentTime = clamp(clipStart, 0, getCurrentDuration() || clipStart);
      applyPlaybackRate(state.playbackRate);
      startAudioPlayback();
      startClipWatcher(clipEnd, onDone);
      return;
    }

    if (appMode === "server" || canUseSwAudio()) {
      // Synchronous src switch + play so iOS Safari preserves user gesture
      pendingClipEnd = clipEnd;
      pendingClipOnDone = onDone;
      selectTrack(item.trackId, { autoplay: true, seekTo: clipStart });
      return;
    }

    await selectTrack(item.trackId, { autoplay: false, seekTo: clipStart });
    if (mySeq !== clipPlaySeq) return;
    if (audio.readyState < 1) {
      await new Promise((resolve) => {
        const onMeta = () => {
          audio.removeEventListener("loadedmetadata", onMeta);
          resolve();
        };
        audio.addEventListener("loadedmetadata", onMeta);
      });
      if (mySeq !== clipPlaySeq) return;
    }

    audio.currentTime = clamp(clipStart, 0, getCurrentDuration() || clipStart);
    applyPlaybackRate(state.playbackRate);
    startAudioPlayback();
    startClipWatcher(clipEnd, onDone);
  }

  function getVocabItemDisplay(item) {
    const edit = state.vocabEdits && state.vocabEdits[item.id];
    if (!edit) return item;
    return {
      ...item,
      en: edit.en !== undefined ? edit.en : item.en,
      ja: edit.ja !== undefined ? edit.ja : item.ja,
      phraseEn: edit.phraseEn !== undefined ? edit.phraseEn : item.phraseEn,
      phraseJa: edit.phraseJa !== undefined ? edit.phraseJa : item.phraseJa,
    };
  }

  function getVocabStatusValue(itemId) {
    const rec = state.vocabStatus && state.vocabStatus[itemId];
    return rec ? rec.status : "unseen";
  }

  function getScopedVocabItems() {
    if (!vocabData || !Array.isArray(vocabData.items)) return [];
    const scope = state.quizPrefs.scope || "all";
    if (scope === "all") return vocabData.items;
    if (scope.startsWith("track:")) {
      const tid = scope.slice("track:".length);
      return vocabData.items.filter((it) => it.trackId === tid);
    }
    return vocabData.items.filter((it) => it.level === scope);
  }

  function filterVocabItems(items, statusFilter) {
    if (statusFilter === "todo") {
      return items.filter((it) => getVocabStatusValue(it.id) !== "known");
    }
    if (statusFilter === "review") {
      return items.filter((it) => getVocabStatusValue(it.id) === "review");
    }
    if (statusFilter === "known") {
      return items.filter((it) => getVocabStatusValue(it.id) === "known");
    }
    return items;
  }

  function rebuildQuizQueue(keepCurrentId = false) {
    const prevId = keepCurrentId && quizQueue[quizIdx] ? quizQueue[quizIdx].id : null;
    const scoped = getScopedVocabItems();
    const filtered = filterVocabItems(scoped, state.quizPrefs.statusFilter);
    const arr = filtered.slice();
    if (state.quizPrefs.shuffle) {
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
    }
    quizQueue = arr;
    if (prevId) {
      const found = quizQueue.findIndex((it) => it.id === prevId);
      quizIdx = found >= 0 ? found : 0;
    } else {
      quizIdx = 0;
    }
    quizRevealed = false;
  }

  function populateQuizScopeOptions() {
    const sel = el.quizScopeSelect;
    const prev = state.quizPrefs.scope || "all";
    while (sel.options.length > 6) {
      sel.remove(6);
    }
    for (const tr of library.tracks) {
      const opt = document.createElement("option");
      opt.value = `track:${tr.id}`;
      opt.textContent = `${String(tr.trackNo).padStart(2, "0")}. ${getDisplayTitle(tr)}`;
      sel.appendChild(opt);
    }
    sel.value = Array.from(sel.options).some((o) => o.value === prev) ? prev : "all";
  }

  function renderQuizMastery() {
    const allItems = vocabData && Array.isArray(vocabData.items) ? vocabData.items : [];
    const totalAll = allItems.length;
    const knownAll = allItems.filter((it) => getVocabStatusValue(it.id) === "known").length;
    const pctAll = totalAll > 0 ? Math.round((knownAll / totalAll) * 100) : 0;
    el.tabQuizBadge.textContent = `${pctAll}%`;

    const scoped = getScopedVocabItems();
    const total = scoped.length;
    let known = 0;
    let review = 0;
    let unseen = 0;
    for (const it of scoped) {
      const st = getVocabStatusValue(it.id);
      if (st === "known") known += 1;
      else if (st === "review") review += 1;
      else unseen += 1;
    }
    const pct = total > 0 ? Math.round((known / total) * 100) : 0;
    el.quizMasteryText.textContent = `覚えた ${known} / ${total} (${pct}%)`;
    el.quizCountsSub.textContent = `まだ ${review} ・ 未 ${unseen}`;
    el.quizMasteryFill.style.width = `${pct}%`;
  }

  function renderQuizCard() {
    const prefs = state.quizPrefs;
    el.quizUndoBtn.disabled = quizUndoStack.length === 0;

    if (quizQueue.length === 0 || quizIdx >= quizQueue.length) {
      el.quizCard.classList.add("hidden");
      el.quizDoneEmpty.classList.remove("hidden");
      el.quizQueuePos.textContent = "0 / 0";
      el.quizDoneMsg.textContent = prefs.statusFilter === "review"
        ? "「まだ（要復習）」の単語はありません。"
        : "この条件の単語はすべてチェック済みです。";
      return;
    }

    el.quizCard.classList.remove("hidden");
    el.quizDoneEmpty.classList.add("hidden");
    el.quizEditForm.classList.add("hidden");
    el.quizQueuePos.textContent = `${quizIdx + 1} / ${quizQueue.length}`;

    const rawItem = quizQueue[quizIdx];
    const item = getVocabItemDisplay(rawItem);
    const st = getVocabStatusValue(item.id);

    el.quizCardNo.textContent = item.displayNo || item.id;
    el.quizCardSection.textContent = item.level === "補足" ? item.section : `${item.level}レベル`;
    el.quizCardStatus.textContent = st === "known" ? "覚えた" : (st === "review" ? "まだ" : "未チェック");
    el.quizCardStatus.className = `quiz-status-badge${st === "known" ? " is-known" : (st === "review" ? " is-review" : "")}`;

    const isEn2Ja = prefs.direction === "en2ja";
    const promptMain = isEn2Ja ? item.en : item.ja;
    const promptSub = isEn2Ja ? (item.phraseEn && item.phraseEn !== item.en ? item.phraseEn : "") : (item.phraseJa && item.phraseJa !== item.ja ? item.phraseJa : "");
    const ansMain = isEn2Ja ? item.ja : item.en;
    const ansSub = isEn2Ja
      ? (item.phraseJa && item.phraseJa !== item.ja ? item.phraseJa : "")
      : (item.phraseEn && item.phraseEn !== item.en ? item.phraseEn : "");

    if (prefs.hidePromptText && !quizRevealed) {
      el.quizPromptMain.textContent = "音声を聞いて思い浮かべる";
      el.quizPromptSub.textContent = isEn2Ja ? "（英語 → 日本語）" : "（日本語 → 英語）";
    } else {
      el.quizPromptMain.textContent = promptMain;
      el.quizPromptSub.textContent = promptSub;
    }

    el.quizAnswerMain.textContent = ansMain;
    el.quizAnswerSub.textContent = ansSub;
    el.quizRevealWrap.classList.toggle("hidden", quizRevealed);
    el.quizAnswerBox.classList.toggle("hidden", !quizRevealed);
  }

  function renderQuizWordList() {
    const query = (el.quizSearchInput.value || "").trim().toLowerCase();
    const scoped = filterVocabItems(getScopedVocabItems(), state.quizPrefs.statusFilter);
    const matched = [];
    for (const raw of scoped) {
      const it = getVocabItemDisplay(raw);
      if (query) {
        const hay = `${it.displayNo || ""} ${it.en} ${it.ja} ${it.phraseEn || ""} ${it.phraseJa || ""}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      matched.push(it);
    }

    el.quizListCount.textContent = `${matched.length}件`;
    el.quizWordList.innerHTML = "";

    if (matched.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "一致する単語がありません。";
      el.quizWordList.appendChild(empty);
      el.quizListMoreWrap.classList.add("hidden");
      return;
    }

    const slice = matched.slice(0, quizListLimit);
    for (const item of slice) {
      const st = getVocabStatusValue(item.id);
      const row = document.createElement("div");
      row.className = "quiz-word-row";

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "quiz-row-play";
      playBtn.textContent = "▶";
      playBtn.title = "再生";
      playBtn.addEventListener("click", () => {
        stopWeakDrill();
        playVocabClip(item, "full");
      });

      const body = document.createElement("div");
      body.className = "quiz-row-body";

      const top = document.createElement("div");
      top.className = "quiz-row-top";
      const no = document.createElement("span");
      no.className = "quiz-row-no tabular";
      no.textContent = item.displayNo || "";
      const en = document.createElement("span");
      en.className = "quiz-row-en";
      en.textContent = item.en;
      top.append(no, en);

      const ja = document.createElement("div");
      ja.className = "quiz-row-ja";
      ja.textContent = item.ja;

      body.append(top, ja);
      if (item.phraseEn && item.phraseEn !== item.en) {
        const phr = document.createElement("div");
        phr.className = "quiz-row-phrase";
        phr.textContent = item.phraseEn;
        body.appendChild(phr);
      }

      const actions = document.createElement("div");
      actions.className = "quiz-row-actions";

      const statusBtn = document.createElement("button");
      statusBtn.type = "button";
      statusBtn.className = `quiz-row-status-btn${st === "known" ? " is-known" : (st === "review" ? " is-review" : "")}`;
      statusBtn.textContent = st === "known" ? "覚えた" : (st === "review" ? "まだ" : "未");
      statusBtn.addEventListener("click", () => {
        const nextSt = st === "unseen" ? "known" : (st === "known" ? "review" : "unseen");
        if (nextSt === "unseen") {
          delete state.vocabStatus[item.id];
        } else {
          const prev = state.vocabStatus[item.id] || { seen: 0, wrong: 0 };
          state.vocabStatus[item.id] = {
            status: nextSt,
            seen: prev.seen + 1,
            wrong: prev.wrong + (nextSt === "review" ? 1 : 0),
            updatedAt: Date.now(),
          };
        }
        renderQuizMastery();
        renderQuizWordList();
        scheduleSave(true);
      });

      actions.appendChild(statusBtn);
      row.append(playBtn, body, actions);
      el.quizWordList.appendChild(row);
    }

    el.quizListMoreWrap.classList.toggle("hidden", matched.length <= quizListLimit);
  }

  function renderQuizAll() {
    const hasVocab = Boolean(vocabData && Array.isArray(vocabData.items) && vocabData.items.length > 0);
    el.quizEmptyVocab.classList.toggle("hidden", hasVocab);
    el.quizWorkspace.classList.toggle("hidden", !hasVocab);
    if (!hasVocab) {
      el.tabQuizBadge.textContent = "未取込";
      return;
    }

    populateQuizScopeOptions();
    const prefs = state.quizPrefs;
    el.quizStatusSelect.value = prefs.statusFilter;

    el.quizSubviewGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subview === prefs.subview);
    });
    el.quizDirectionGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.dir === prefs.direction);
    });
    el.quizToggleAutoplay.classList.toggle("active", prefs.autoPlay);
    el.quizToggleAutoplay.setAttribute("aria-pressed", String(prefs.autoPlay));
    el.quizToggleHide.classList.toggle("active", prefs.hidePromptText);
    el.quizToggleHide.setAttribute("aria-pressed", String(prefs.hidePromptText));
    el.quizToggleShuffle.classList.toggle("active", prefs.shuffle);
    el.quizToggleShuffle.setAttribute("aria-pressed", String(prefs.shuffle));

    const isTest = prefs.subview === "test";
    el.quizTestPane.classList.toggle("hidden", !isTest);
    el.quizListPane.classList.toggle("hidden", isTest);

    renderQuizMastery();
    if (isTest) {
      renderQuizCard();
    } else {
      renderQuizWordList();
    }
  }

  function markCurrentQuizItem(status) {
    if (quizIdx >= quizQueue.length) return;
    stopWeakDrill();
    const item = quizQueue[quizIdx];
    const prevRec = state.vocabStatus[item.id] ? { ...state.vocabStatus[item.id] } : null;
    quizUndoStack.push({ itemId: item.id, idx: quizIdx, prevRec });
    if (quizUndoStack.length > 30) quizUndoStack.shift();

    const base = prevRec || { seen: 0, wrong: 0 };
    state.vocabStatus[item.id] = {
      status,
      seen: base.seen + 1,
      wrong: base.wrong + (status === "review" ? 1 : 0),
      updatedAt: Date.now(),
    };

    quizIdx += 1;
    quizRevealed = false;
    if (quizIdx >= quizQueue.length) {
      rebuildQuizQueue(false);
    }

    renderQuizMastery();
    renderQuizCard();
    scheduleSave(true);

    if (state.quizPrefs.autoPlay && quizQueue[quizIdx]) {
      playVocabClip(quizQueue[quizIdx], "prompt");
    }
  }

  function startWeakDrill() {
    if (weakDrillActive) {
      stopWeakDrill();
      audio.pause();
      return;
    }

    const weakItems = filterVocabItems(getScopedVocabItems(), "review");
    if (weakItems.length === 0) {
      showNotice("「まだ（要復習）」に登録された単語がありません。", 3000);
      return;
    }

    state.quizPrefs.subview = "test";
    state.quizPrefs.statusFilter = "review";
    el.quizStatusSelect.value = "review";
    quizQueue = weakItems.slice();
    quizIdx = 0;
    quizRevealed = true;
    weakDrillActive = true;
    el.quizWeakDrillBtn.classList.add("is-active");
    el.quizWeakDrillBtn.textContent = "連続再生を停止";
    renderQuizAll();

    const stepDrill = () => {
      if (!weakDrillActive) return;
      if (quizIdx >= quizQueue.length) {
        quizIdx = 0;
      }
      quizRevealed = true;
      renderQuizCard();
      const item = quizQueue[quizIdx];
      playVocabClip(item, "full", () => {
        if (!weakDrillActive) return;
        weakDrillTimer = setTimeout(() => {
          quizIdx += 1;
          stepDrill();
        }, 600);
      });
    };
    stepDrill();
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
      vocabData = await window.OfflineStore.loadVocab();
      if (vocabData) rebuildQuizQueue(false);
      applyCoverAssets();

      el.importProgressWrap.classList.add("hidden");
      if (library.tracks.length > 0) {
        showImportView(false);
        const target = getTrackById(state.currentTrackId) || library.tracks[0];
        await selectTrack(target.id, { autoplay: false });
        const msg = result.vocabCount > 0
          ? `${result.count}曲と単語データ（${result.vocabCount}語）を取り込みました`
          : `${result.count}曲を取り込みました（オフライン再生可能）`;
        showNotice(msg, 3500);
      } else if (result.vocabCount > 0) {
        showImportView(false);
        renderHeader();
        renderSettings();
        renderQuizAll();
        showNotice(`単語データ（${result.vocabCount}語）を取り込みました`, 3500);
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
      if (pendingClipEnd !== null) {
        const endVal = pendingClipEnd;
        const doneCb = pendingClipOnDone;
        pendingClipEnd = null;
        pendingClipOnDone = null;
        startClipWatcher(endVal, doneCb);
      }
      renderScrubberTicks();
      renderScrubberPins();
      renderAbControls();
      updateScrubberUI();
      renderTrackList();
    });

    audio.addEventListener("playing", () => {
      applyPlaybackRate(state.playbackRate);
    });

    audio.addEventListener("play", () => {
      applyPlaybackRate(state.playbackRate);
      renderNowPlaying();
      renderTrackList();
      startAbWatcher();
      const cur = getCurrentTrack();
      if (cur && appMode === "offline" && !canUseSwAudio()) {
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
    el.settingsVocabImportBtn.addEventListener("click", () => {
      el.settingsPopover.classList.add("hidden");
      el.settingsBtn.setAttribute("aria-expanded", "false");
      el.vocabFileInput.click();
    });
    el.offlineFileInput.addEventListener("change", () => {
      handleOfflineFileSelection(el.offlineFileInput.files);
    });
    el.quizVocabImportBtn.addEventListener("click", () => {
      el.vocabFileInput.click();
    });
    el.vocabFileInput.addEventListener("change", async () => {
      const files = el.vocabFileInput.files;
      if (!files || files.length === 0 || !window.OfflineStore) return;
      try {
        const res = await window.OfflineStore.importFiles(files);
        vocabData = await window.OfflineStore.loadVocab();
        rebuildQuizQueue(false);
        renderQuizAll();
        if (res.vocabCount > 0) {
          showNotice(`単語データ（${res.vocabCount}語）を取り込みました`, 3500);
        } else {
          showNotice("単語データが見つかりませんでした。vocab.json を選択してください。", 4000);
        }
      } catch (err) {
        showNotice(err && err.message ? err.message : "単語データの取り込みに失敗しました", 4000);
      } finally {
        el.vocabFileInput.value = "";
      }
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

    el.playPauseBtn.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      togglePlayPause();
    });
    el.prevTrackBtn.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      stepTrack(-1);
    });
    el.nextTrackBtn.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      stepTrack(1);
    });
    el.skipBack10.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      seekRelative(-10);
    });
    el.skipBack3.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      seekRelative(-3);
    });
    el.skipFwd5.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      seekRelative(5);
    });
    el.skipFwd10.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
      seekRelative(10);
    });
    el.restartBtn.addEventListener("click", () => {
      stopWeakDrill();
      stopClipWatcher();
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

    // Right panel tabs & Mobile mode switcher
    const setMobileMode = (mode) => {
      const isQuizMode = mode === "quiz";
      document.body.classList.toggle("mobile-quiz-mode", isQuizMode);
      el.mobileModePlayer.classList.toggle("active", !isQuizMode);
      el.mobileModeQuiz.classList.toggle("active", isQuizMode);
    };

    const switchTab = (tab) => {
      activeTabName = tab;
      const isTracks = tab === "tracks";
      const isBookmarks = tab === "bookmarks";
      const isQuiz = tab === "quiz";
      el.tabTracks.classList.toggle("active", isTracks);
      el.tabBookmarks.classList.toggle("active", isBookmarks);
      el.tabQuiz.classList.toggle("active", isQuiz);
      el.tabTracks.setAttribute("aria-selected", String(isTracks));
      el.tabBookmarks.setAttribute("aria-selected", String(isBookmarks));
      el.tabQuiz.setAttribute("aria-selected", String(isQuiz));
      el.viewTracks.classList.toggle("hidden", !isTracks);
      el.viewBookmarks.classList.toggle("hidden", !isBookmarks);
      el.viewQuiz.classList.toggle("hidden", !isQuiz);
      if (isQuiz) {
        setMobileMode("quiz");
        renderQuizAll();
      }
    };
    el.tabTracks.addEventListener("click", () => switchTab("tracks"));
    el.tabBookmarks.addEventListener("click", () => switchTab("bookmarks"));
    el.tabQuiz.addEventListener("click", () => switchTab("quiz"));

    el.mobileModePlayer.addEventListener("click", () => {
      setMobileMode("player");
      if (activeTabName === "quiz") switchTab("tracks");
    });
    el.mobileModeQuiz.addEventListener("click", () => {
      setMobileMode("quiz");
      switchTab("quiz");
    });

    // Memory Check (Quiz) Events
    el.quizSubviewGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-subview]");
      if (!btn) return;
      stopWeakDrill();
      state.quizPrefs.subview = btn.dataset.subview;
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizScopeSelect.addEventListener("change", () => {
      stopWeakDrill();
      state.quizPrefs.scope = el.quizScopeSelect.value;
      quizListLimit = 80;
      rebuildQuizQueue(false);
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizStatusSelect.addEventListener("change", () => {
      stopWeakDrill();
      state.quizPrefs.statusFilter = el.quizStatusSelect.value;
      quizListLimit = 80;
      rebuildQuizQueue(false);
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizDirectionGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dir]");
      if (!btn) return;
      stopWeakDrill();
      state.quizPrefs.direction = btn.dataset.dir;
      quizRevealed = false;
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizToggleAutoplay.addEventListener("click", () => {
      state.quizPrefs.autoPlay = !state.quizPrefs.autoPlay;
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizToggleHide.addEventListener("click", () => {
      state.quizPrefs.hidePromptText = !state.quizPrefs.hidePromptText;
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizToggleShuffle.addEventListener("click", () => {
      stopWeakDrill();
      state.quizPrefs.shuffle = !state.quizPrefs.shuffle;
      rebuildQuizQueue(false);
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizWeakDrillBtn.addEventListener("click", startWeakDrill);

    el.quizRevealBtn.addEventListener("click", () => {
      quizRevealed = true;
      renderQuizCard();
      const item = quizQueue[quizIdx];
      if (item && state.quizPrefs.direction === "ja2en") {
        playVocabClip(item, "answer");
      }
    });

    el.quizReplayBtn.addEventListener("click", () => {
      stopWeakDrill();
      const item = quizQueue[quizIdx];
      if (!item) return;
      playVocabClip(item, quizRevealed && state.quizPrefs.direction === "ja2en" ? "answer" : "prompt");
    });

    el.quizPhraseBtn.addEventListener("click", () => {
      stopWeakDrill();
      const item = quizQueue[quizIdx];
      if (item) playVocabClip(item, "full");
    });

    el.quizUndoBtn.addEventListener("click", () => {
      if (quizUndoStack.length === 0) return;
      stopWeakDrill();
      const snap = quizUndoStack.pop();
      if (snap.prevRec === null) {
        delete state.vocabStatus[snap.itemId];
      } else {
        state.vocabStatus[snap.itemId] = snap.prevRec;
      }
      const found = quizQueue.findIndex((it) => it.id === snap.itemId);
      if (found >= 0) {
        quizIdx = found;
      } else {
        rebuildQuizQueue(false);
      }
      quizRevealed = false;
      renderQuizAll();
      scheduleSave(true);
    });

    el.quizMarkReviewBtn.addEventListener("click", () => markCurrentQuizItem("review"));
    el.quizMarkKnownBtn.addEventListener("click", () => markCurrentQuizItem("known"));

    el.quizResetFilterBtn.addEventListener("click", () => {
      state.quizPrefs.statusFilter = "all";
      rebuildQuizQueue(false);
      renderQuizAll();
      scheduleSave(false);
    });

    el.quizCardEditBtn.addEventListener("click", () => {
      const raw = quizQueue[quizIdx];
      if (!raw) return;
      const item = getVocabItemDisplay(raw);
      el.quizEditEn.value = item.en;
      el.quizEditJa.value = item.ja;
      el.quizEditPhraseEn.value = item.phraseEn || "";
      el.quizEditForm.classList.toggle("hidden");
    });

    el.quizEditCancel.addEventListener("click", () => {
      el.quizEditForm.classList.add("hidden");
    });

    el.quizEditSave.addEventListener("click", () => {
      const raw = quizQueue[quizIdx];
      if (!raw) return;
      state.vocabEdits[raw.id] = {
        en: el.quizEditEn.value.trim() || raw.en,
        ja: el.quizEditJa.value.trim() || raw.ja,
        phraseEn: el.quizEditPhraseEn.value.trim(),
      };
      el.quizEditForm.classList.add("hidden");
      renderQuizCard();
      scheduleSave(true);
      showNotice("単語テキストを修正しました");
    });

    el.quizSearchInput.addEventListener("input", () => {
      quizListLimit = 80;
      renderQuizWordList();
    });

    el.quizListMore.addEventListener("click", () => {
      quizListLimit += 80;
      renderQuizWordList();
    });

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
          stopWeakDrill();
          stopClipWatcher();
          togglePlayPause();
          break;
        case "ArrowLeft":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
          seekRelative(e.shiftKey ? -3 : -5);
          break;
        case "ArrowRight":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
          seekRelative(e.shiftKey ? 3 : 5);
          break;
        case "j":
        case "J":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
          seekRelative(-10);
          break;
        case "l":
        case "L":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
          seekRelative(10);
          break;
        case "n":
        case "N":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
          stepTrack(1);
          break;
        case "p":
        case "P":
          e.preventDefault();
          stopWeakDrill();
          stopClipWatcher();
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
          stopWeakDrill();
          stopClipWatcher();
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
        const [stateRes, vocabRes] = await Promise.all([
          fetch("./api/state", { cache: "no-store" }),
          fetch("./api/vocab", { cache: "no-store" }),
        ]);
        if (stateRes.ok) serverState = await stateRes.json();
        if (vocabRes.ok) vocabData = await vocabRes.json();
      } catch (_) {}
      const hasServerData = serverState && Object.keys(serverState).length > 0;
      state = mergeState(hasServerData ? serverState : localState);
    } else {
      appMode = "offline";
      state = mergeState(localState);
      if (window.OfflineStore) {
        try {
          library = await window.OfflineStore.loadLibrary();
          vocabData = await window.OfflineStore.loadVocab();
        } catch (err) {
          showNotice(err && err.message ? err.message : "オフラインデータの読み込みに失敗しました", 5000);
        }
      }
    }

    if (vocabData) {
      rebuildQuizQueue(false);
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
      renderQuizAll();
      showImportView(true);
    } else {
      renderHeader();
      renderSettings();
      renderQuizAll();
      showImportView(false);
      renderTrackList();
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (appMode === "offline" && audio.paused && library.tracks.length > 0) {
          const cur = getCurrentTrack();
          if (cur) {
            audio.removeAttribute("data-track-id");
            selectTrack(cur.id, { autoplay: false });
          }
        }
      });
    }
  }

  init();
})();
