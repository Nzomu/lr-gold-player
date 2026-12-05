(() => {
  "use strict";

  const DB_NAME = "lr_gold_offline_v1";
  const DB_VERSION = 2;
  const STORE_TRACKS = "tracks";
  const STORE_META = "meta";
  const STORE_VOCAB = "vocab";

  const AUDIO_EXT_RE = /\.(mp3|m4a|wav|ogg)$/i;

  const LR_GOLD_PRESETS = {
    "01.mp3": { trackNo: 1, level: "600点", section: "600点レベル", title: "助走の400語（001〜100）", badge: "001–100" },
    "02.mp3": { trackNo: 2, level: "600点", section: "600点レベル", title: "助走の400語（101〜200）", badge: "101–200" },
    "03.mp3": { trackNo: 3, level: "600点", section: "600点レベル", title: "助走の400語（201〜300）", badge: "201–300" },
    "04.mp3": { trackNo: 4, level: "600点", section: "600点レベル", title: "助走の400語（301〜400）", badge: "301–400" },
    "05.mp3": { trackNo: 5, level: "補足", section: "Supplement 1", title: "パート1重要語100", badge: "Part 1" },
    "06.mp3": { trackNo: 6, level: "補足", section: "Supplement 2", title: "日常単語", badge: "日常" },
    "07.mp3": { trackNo: 7, level: "730点", section: "730点レベル", title: "加速の300語（401〜500）", badge: "401–500" },
    "08.mp3": { trackNo: 8, level: "730点", section: "730点レベル", title: "加速の300語（501〜600）", badge: "501–600" },
    "09.mp3": { trackNo: 9, level: "730点", section: "730点レベル", title: "加速の300語（601〜700）", badge: "601–700" },
    "10.mp3": { trackNo: 10, level: "補足", section: "Supplement 3", title: "部署・職業名", badge: "部署・職業" },
    "11.mp3": { trackNo: 11, level: "補足", section: "Supplement 4", title: "前置詞・接続詞・接続副詞", badge: "文法語" },
    "12.mp3": { trackNo: 12, level: "860点", section: "860点レベル", title: "飛躍の200語（701〜800）", badge: "701–800" },
    "13.mp3": { trackNo: 13, level: "860点", section: "860点レベル", title: "飛躍の200語（801〜900）", badge: "801–900" },
    "14.mp3": { trackNo: 14, level: "補足", section: "Supplement 5", title: "多義語", badge: "多義語" },
    "15.mp3": { trackNo: 15, level: "990点", section: "990点レベル", title: "頂点の100語（901〜1000）", badge: "901–1000" },
    "16.mp3": { trackNo: 16, level: "補足", section: "Supplement 6", title: "定型表現120", badge: "定型表現" },
  };

  const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const MPEG2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

  function naturalCompare(a, b) {
    const partsA = String(a).split(/(\d+)/);
    const partsB = String(b).split(/(\d+)/);
    const len = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < len; i += 1) {
      const pa = partsA[i] || "";
      const pb = partsB[i] || "";
      const na = /^\d+$/.test(pa);
      const nb = /^\d+$/.test(pb);
      if (na && nb) {
        const diff = Number(pa) - Number(pb);
        if (diff !== 0) return diff;
      } else {
        const cmp = pa.toLowerCase().localeCompare(pb.toLowerCase());
        if (cmp !== 0) return cmp;
      }
    }
    return 0;
  }

  function audioMimeFor(filename) {
    const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase();
    if (ext === ".mp3") return "audio/mpeg";
    if (ext === ".m4a") return "audio/mp4";
    if (ext === ".wav") return "audio/wav";
    if (ext === ".ogg") return "audio/ogg";
    return "application/octet-stream";
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("このブラウザではIndexedDBが利用できません"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_TRACKS)) {
          db.createObjectStore(STORE_TRACKS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_VOCAB)) {
          db.createObjectStore(STORE_VOCAB, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDBを開けませんでした"));
    });
  }

  async function requestPersist() {
    try {
      if (navigator.storage && typeof navigator.storage.persist === "function") {
        return await navigator.storage.persist();
      }
    } catch (_) {}
    return false;
  }

  async function saveTrackRecord(record) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, "readwrite");
      tx.objectStore(STORE_TRACKS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("トラックの保存に失敗しました"));
      };
    });
  }

  async function saveMeta(metaRecord) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key: "library", ...metaRecord });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("メタデータの保存に失敗しました"));
      };
    });
  }

  async function getTrackBlob(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, "readonly");
      const req = tx.objectStore(STORE_TRACKS).get(id);
      req.onsuccess = () => {
        db.close();
        const rec = req.result;
        resolve(rec ? rec.blob || null : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error("音声データの読み込みに失敗しました"));
      };
    });
  }

  async function loadLibrary() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_TRACKS, STORE_META], "readonly");
      const tracksReq = tx.objectStore(STORE_TRACKS).getAll();
      const metaReq = tx.objectStore(STORE_META).get("library");

      tx.oncomplete = () => {
        db.close();
        const rawTracks = Array.isArray(tracksReq.result) ? tracksReq.result : [];
        const tracks = rawTracks
          .map(({ blob: _unusedBlob, ...rest }) => rest)
          .sort((a, b) => {
            if (a.trackNo !== b.trackNo) return a.trackNo - b.trackNo;
            return naturalCompare(a.filename, b.filename);
          });
        const meta = metaReq.result || {};
        resolve({
          album: meta.album || (tracks.length > 0 ? "TOEIC L&R TEST 出る単特急 金のフレーズ" : ""),
          artist: meta.artist || "",
          hasCover: Boolean(meta.coverBlob),
          coverBlob: meta.coverBlob || null,
          tracks,
        });
      };

      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("保存済みライブラリの読み込みに失敗しました"));
      };
    });
  }

  async function clearAll() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_TRACKS, STORE_META], "readwrite");
      tx.objectStore(STORE_TRACKS).clear();
      tx.objectStore(STORE_META).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("保存済みデータの削除に失敗しました"));
      };
    });
  }

  async function saveVocab(vocabObj) {
    if (!vocabObj || !Array.isArray(vocabObj.items)) {
      throw new Error("vocab.json の形式が正しくありません。");
    }
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_VOCAB, "readwrite");
      tx.objectStore(STORE_VOCAB).put({ key: "vocab", ...vocabObj });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("単語データの保存に失敗しました"));
      };
    });
  }

  async function loadVocab() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_VOCAB, "readonly");
      const req = tx.objectStore(STORE_VOCAB).get("vocab");
      req.onsuccess = () => {
        db.close();
        const res = req.result;
        if (!res || !Array.isArray(res.items)) {
          resolve(null);
          return;
        }
        const { key: _k, ...rest } = res;
        resolve(rest);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error("単語データの読み込みに失敗しました"));
      };
    });
  }

  async function clearVocab() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_VOCAB, "readwrite");
      tx.objectStore(STORE_VOCAB).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error("単語データの削除に失敗しました"));
      };
    });
  }

  async function importVocabJsonFile(file) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.items)) {
      throw new Error("有効な vocab.json（items 配列）ではありません。");
    }
    await saveVocab(parsed);
    return parsed;
  }

  // --- ID3v2 + Cover + CBR MP3 Duration Parser ---

  function decodeId3Text(bytes, encByte) {
    if (!bytes || bytes.length === 0) return "";
    let decoded = "";
    try {
      if (encByte === 0) {
        decoded = new TextDecoder("iso-8859-1").decode(bytes);
      } else if (encByte === 1) {
        if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
          decoded = new TextDecoder("utf-16be").decode(bytes.subarray(2));
        } else if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
          decoded = new TextDecoder("utf-16le").decode(bytes.subarray(2));
        } else {
          decoded = new TextDecoder("utf-16le").decode(bytes);
        }
      } else if (encByte === 2) {
        decoded = new TextDecoder("utf-16be").decode(bytes);
      } else {
        decoded = new TextDecoder("utf-8").decode(bytes);
      }
    } catch (_) {
      decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    return decoded.replace(/\u0000/g, "").trim();
  }

  function parseApicFrame(body) {
    if (body.length < 4) return null;
    const enc = body[0];
    let mimeEnd = body.indexOf(0, 1);
    if (mimeEnd === -1) return null;
    let mime = new TextDecoder("ascii").decode(body.subarray(1, mimeEnd)).trim() || "image/jpeg";
    if (mime === "image/jpg") mime = "image/jpeg";

    let pos = mimeEnd + 1;
    if (pos >= body.length) return null;
    pos += 1; // picture type byte

    if (enc === 1 || enc === 2) {
      while (pos + 1 < body.length) {
        if (body[pos] === 0 && body[pos + 1] === 0) {
          pos += 2;
          break;
        }
        pos += 2;
      }
    } else {
      const descEnd = body.indexOf(0, pos);
      if (descEnd === -1) return null;
      pos = descEnd + 1;
    }

    if (pos >= body.length) return null;
    const imgBytes = body.slice(pos);
    return new Blob([imgBytes], { type: mime });
  }

  function estimateMp3Duration(headBytes, tailBytes, audioStart, totalSize) {
    let hasId3v1 = false;
    if (tailBytes && tailBytes.length >= 3 && tailBytes[0] === 0x54 && tailBytes[1] === 0x41 && tailBytes[2] === 0x47) {
      hasId3v1 = true;
    }
    const audioEnd = totalSize - (hasId3v1 ? 128 : 0);
    const audioBytes = Math.max(0, audioEnd - audioStart);
    if (audioBytes === 0) return 0;

    const scanStart = Math.min(audioStart, headBytes.length);
    const scanEnd = Math.min(headBytes.length, scanStart + 16384);
    let bitrateBps = 0;

    for (let i = scanStart; i + 4 < scanEnd; i += 1) {
      if (headBytes[i] === 0xFF && (headBytes[i + 1] & 0xE0) === 0xE0) {
        const b1 = headBytes[i + 1];
        const b2 = headBytes[i + 2];
        const verBits = (b1 >> 3) & 0x03;
        const layerBits = (b1 >> 1) & 0x03;
        const brIdx = (b2 >> 4) & 0x0F;
        const srIdx = (b2 >> 2) & 0x03;
        if (verBits !== 1 && layerBits === 1 && brIdx > 0 && brIdx < 15 && srIdx < 3) {
          const table = verBits === 3 ? MPEG1_L3_BITRATES : MPEG2_L3_BITRATES;
          const kbps = table[brIdx];
          if (kbps > 0) {
            bitrateBps = kbps * 1000;
            break;
          }
        }
      }
    }

    if (bitrateBps <= 0) return 0;
    return Math.round(((audioBytes * 8) / bitrateBps) * 100) / 100;
  }

  async function parseAudioMeta(filename, blob) {
    const headLen = Math.min(blob.size, 262144);
    const headBuf = await blob.slice(0, headLen).arrayBuffer();
    const headBytes = new Uint8Array(headBuf);

    let tailBytes = null;
    if (blob.size >= 128) {
      const tailBuf = await blob.slice(blob.size - 128, blob.size).arrayBuffer();
      tailBytes = new Uint8Array(tailBuf);
    }

    const tags = {};
    let coverBlob = null;
    let audioStart = 0;

    if (headBytes.length >= 10 && headBytes[0] === 0x49 && headBytes[1] === 0x44 && headBytes[2] === 0x33) {
      const ver = headBytes[3];
      const flags = headBytes[5];
      const tagSize =
        ((headBytes[6] & 0x7F) << 21) |
        ((headBytes[7] & 0x7F) << 14) |
        ((headBytes[8] & 0x7F) << 7) |
        (headBytes[9] & 0x7F);

      audioStart = 10 + tagSize + (flags & 0x10 ? 10 : 0);
      const tagEnd = Math.min(headBytes.length, 10 + tagSize);
      const view = new DataView(headBuf);
      let pos = 10;

      if ((flags & 0x40) && pos + 4 <= tagEnd) {
        const extSize = ver === 4
          ? (((headBytes[pos] & 0x7F) << 21) | ((headBytes[pos + 1] & 0x7F) << 14) | ((headBytes[pos + 2] & 0x7F) << 7) | (headBytes[pos + 3] & 0x7F))
          : view.getUint32(pos, false);
        pos += ver === 4 ? extSize : 4 + extSize;
      }

      const ascii = new TextDecoder("ascii");
      while (pos + 10 <= tagEnd) {
        if (headBytes[pos] === 0 && headBytes[pos + 1] === 0 && headBytes[pos + 2] === 0 && headBytes[pos + 3] === 0) {
          break;
        }
        const fsize = ver === 4
          ? (((headBytes[pos + 4] & 0x7F) << 21) | ((headBytes[pos + 5] & 0x7F) << 14) | ((headBytes[pos + 6] & 0x7F) << 7) | (headBytes[pos + 7] & 0x7F))
          : view.getUint32(pos + 4, false);

        if (fsize <= 0 || pos + 10 + fsize > tagEnd) break;
        const key = ascii.decode(headBytes.subarray(pos, pos + 4));
        const body = headBytes.subarray(pos + 10, pos + 10 + fsize);
        pos += 10 + fsize;

        if (key === "TALB" || key === "TPE1" || key === "TPE2" || key === "TIT2" || key === "TRCK") {
          const val = decodeId3Text(body.subarray(1), body[0]);
          if (val) tags[key] = val;
        } else if (key === "APIC" && !coverBlob) {
          coverBlob = parseApicFrame(body);
        }
      }
    }

    let duration = 0;
    if (/\.mp3$/i.test(filename)) {
      duration = estimateMp3Duration(headBytes, tailBytes, audioStart, blob.size);
    }

    return { tags, coverBlob, duration };
  }

  // --- Memory-Safe Slice-Based ZIP Extractor ---

  async function extractAudioEntriesFromZip(file, onEntry) {
    const tailSize = Math.min(file.size, 65536);
    const tailBuf = await file.slice(file.size - tailSize, file.size).arrayBuffer();
    const tailView = new DataView(tailBuf);

    let eocdOffset = -1;
    for (let i = tailSize - 22; i >= 0; i -= 1) {
      if (tailView.getUint32(i, true) === 0x06054b50) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen === tailSize) {
          eocdOffset = i;
          break;
        }
      }
    }

    if (eocdOffset === -1) {
      throw new Error("ZIPファイルの目次（EOCD）を読み取れませんでした。");
    }

    const cdSize = tailView.getUint32(eocdOffset + 12, true);
    const cdOffset = tailView.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize > file.size) {
      throw new Error("ZIPファイルが破損しているか未対応形式（ZIP64等）です。");
    }

    const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
    const cdView = new DataView(cdBuf);
    const utf8 = new TextDecoder("utf-8", { fatal: false });

    const entries = [];
    let pos = 0;
    while (pos + 46 <= cdBuf.byteLength) {
      if (cdView.getUint32(pos, true) !== 0x02014b50) break;
      const method = cdView.getUint16(pos + 10, true);
      const compSize = cdView.getUint32(pos + 20, true);
      const nameLen = cdView.getUint16(pos + 28, true);
      const extraLen = cdView.getUint16(pos + 30, true);
      const commentLen = cdView.getUint16(pos + 32, true);
      const localHeaderOffset = cdView.getUint32(pos + 42, true);

      const rawName = utf8.decode(new Uint8Array(cdBuf, pos + 46, nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      if (rawName.endsWith("/") || rawName.startsWith("__MACOSX/")) continue;
      const base = rawName.split("/").pop() || "";
      if (!base || base.startsWith("._")) continue;
      const isVocabJson = base.toLowerCase() === "vocab.json";
      if (!isVocabJson && !AUDIO_EXT_RE.test(base)) continue;

      entries.push({ filename: base, method, compSize, localHeaderOffset, isVocabJson });
    }

    if (entries.length === 0) {
      throw new Error("ZIP内に音声ファイル（MP3等）が見つかりませんでした。");
    }

    entries.sort((a, b) => naturalCompare(a.filename, b.filename));

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const lhBuf = await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer();
      const lhView = new DataView(lhBuf);
      if (lhView.getUint32(0, true) !== 0x04034b50) {
        throw new Error(`${entry.filename} のZIPヘッダが不正です。`);
      }
      const lhNameLen = lhView.getUint16(26, true);
      const lhExtraLen = lhView.getUint16(28, true);
      const dataStart = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const mime = entry.isVocabJson ? "application/json" : audioMimeFor(entry.filename);

      let audioBlob;
      if (entry.method === 0) {
        const rawBuf = await file.slice(dataStart, dataStart + entry.compSize).arrayBuffer();
        audioBlob = new Blob([rawBuf], { type: mime });
      } else if (entry.method === 8) {
        if (typeof DecompressionStream === "undefined") {
          throw new Error("このブラウザは圧縮ZIPの展開に未対応です。解凍したMP3またはlr_gold.zipを選択してください。");
        }
        const compressedSlice = file.slice(dataStart, dataStart + entry.compSize);
        const ds = new DecompressionStream("deflate-raw");
        const rawOut = await new Response(compressedSlice.stream().pipeThrough(ds)).blob();
        audioBlob = new Blob([rawOut], { type: mime });
      } else {
        throw new Error(`${entry.filename} のZIP圧縮方式（method ${entry.method}）に未対応です。`);
      }

      await onEntry({
        filename: entry.filename,
        blob: audioBlob,
        isVocabJson: entry.isVocabJson,
        index: i + 1,
        total: entries.length,
      });
    }
  }

  // --- Unified File / ZIP Importer ---

  async function importFiles(fileList, onProgress) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return { count: 0, vocabCount: 0 };

    await requestPersist();

    const zipFiles = files.filter((f) => /\.zip$/i.test(f.name));
    const jsonFiles = files.filter((f) => /\.json$/i.test(f.name));
    const audioFiles = files
      .filter((f) => AUDIO_EXT_RE.test(f.name) && !f.name.startsWith("._"))
      .sort((a, b) => naturalCompare(a.name, b.name));

    if (zipFiles.length === 0 && audioFiles.length === 0 && jsonFiles.length === 0) {
      throw new Error("ZIPファイル、音声ファイル（MP3等）、または vocab.json を選択してください。");
    }

    let album = "";
    let artist = "";
    let coverBlob = null;
    let savedCount = 0;
    let vocabCount = 0;

    for (const jf of jsonFiles) {
      if (onProgress) onProgress({ current: 1, total: 1, filename: jf.name });
      const vocabObj = await importVocabJsonFile(jf);
      vocabCount = vocabObj.items.length;
    }

    async function processAudioBlob(filename, blob, idx, total) {
      if (onProgress) onProgress({ current: idx, total, filename });
      const { tags, coverBlob: foundCover, duration } = await parseAudioMeta(filename, blob);
      if (!album && tags.TALB) album = tags.TALB;
      if (!artist && (tags.TPE1 || tags.TPE2)) artist = tags.TPE1 || tags.TPE2;
      if (!coverBlob && foundCover) coverBlob = foundCover;

      const preset = LR_GOLD_PRESETS[filename] || null;
      const trckRaw = (tags.TRCK || "").split("/")[0].trim();
      const trackNo = preset
        ? preset.trackNo
        : (/^\d+$/.test(trckRaw) ? Number(trckRaw) : idx);

      const record = {
        id: filename,
        filename,
        trackNo,
        level: preset ? preset.level : "すべて",
        section: preset ? preset.section : (album || "音声"),
        title: preset ? preset.title : (tags.TIT2 || filename.replace(AUDIO_EXT_RE, "")),
        badge: preset ? preset.badge : String(trackNo).padStart(2, "0"),
        duration,
        size: blob.size,
        blob,
      };

      await saveTrackRecord(record);
      savedCount += 1;
    }

    for (const zf of zipFiles) {
      await extractAudioEntriesFromZip(zf, async ({ filename, blob, isVocabJson, index, total }) => {
        if (isVocabJson) {
          if (onProgress) onProgress({ current: index, total, filename });
          const parsed = JSON.parse(await blob.text());
          if (parsed && Array.isArray(parsed.items)) {
            await saveVocab(parsed);
            vocabCount = parsed.items.length;
          }
          return;
        }
        await processAudioBlob(filename, blob, index, total);
      });
    }

    for (let i = 0; i < audioFiles.length; i += 1) {
      const f = audioFiles[i];
      const rawBuf = await f.arrayBuffer();
      const materialized = new Blob([rawBuf], { type: audioMimeFor(f.name) });
      await processAudioBlob(f.name, materialized, i + 1, audioFiles.length);
    }

    if (savedCount > 0) {
      const existing = await loadLibrary();
      await saveMeta({
        album: album || existing.album || "TOEIC L&R TEST 出る単特急 金のフレーズ",
        artist: artist || existing.artist || "",
        coverBlob: coverBlob || existing.coverBlob || null,
      });
    }

    return { count: savedCount, vocabCount };
  }

  window.OfflineStore = {
    loadLibrary,
    getTrackBlob,
    importFiles,
    clearAll,
    saveVocab,
    loadVocab,
    clearVocab,
    importVocabJsonFile,
    requestPersist,
  };
})();
