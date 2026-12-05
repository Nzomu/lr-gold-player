const CACHE_NAME = "lr-gold-shell-v6";
const IDB_NAME = "lr_gold_offline_v1";
const IDB_STORE_TRACKS = "tracks";
const SW_RANGE_CHUNK_BYTES = 1048576; // 1 MB cap for open-ended Range requests

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./offline-store.js",
  "./manifest.json",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
];

function getTrackRecordFromIdb(trackId) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_TRACKS)) {
        db.close();
        resolve(null);
        return;
      }
      const tx = db.transaction(IDB_STORE_TRACKS, "readonly");
      const getReq = tx.objectStore(IDB_STORE_TRACKS).get(trackId);
      getReq.onsuccess = () => {
        db.close();
        resolve(getReq.result || null);
      };
      getReq.onerror = () => {
        db.close();
        reject(getReq.error || new Error("IndexedDB read failed"));
      };
    };
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

function parseRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;
  let spec = rangeHeader.slice("bytes=".length).trim();
  if (spec.includes(",")) spec = spec.split(",", 1)[0].trim();
  const dash = spec.indexOf("-");
  if (dash === -1) return null;

  const startStr = spec.slice(0, dash).trim();
  const endStr = spec.slice(dash + 1).trim();
  if (!startStr && !endStr) return null;

  let start;
  let end;
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - Math.floor(suffix));
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) return null;
    start = Math.floor(start);
    if (!endStr) {
      end = Math.min(totalSize - 1, start + SW_RANGE_CHUNK_BYTES - 1);
    } else {
      end = Number(endStr);
      if (!Number.isFinite(end) || end < start) return null;
      end = Math.min(totalSize - 1, Math.floor(end));
    }
  }

  return { start, end };
}

async function handleLocalAudioRequest(request, url) {
  try {
    const marker = "/local-audio/";
    const idx = url.pathname.indexOf(marker);
    const encodedName = url.pathname.slice(idx + marker.length);
    const filename = decodeURIComponent(encodedName);
    if (!filename || filename.includes("/") || filename.includes("..")) {
      return new Response(JSON.stringify({ ok: false, error: "Invalid filename" }), {
        status: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    const rec = await getTrackRecordFromIdb(filename);
    if (!rec || !rec.blob) {
      return new Response(JSON.stringify({ ok: false, error: "Track not found in IndexedDB" }), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    const blob = rec.blob;
    const total = blob.size;
    const mime = blob.type || "audio/mpeg";
    const rangeHeader = request.headers.get("Range");

    if (rangeHeader) {
      const parsed = parseRange(rangeHeader, total);
      if (!parsed) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      const { start, end } = parsed;
      const buf = await blob.slice(start, end + 1).arrayBuffer();
      return new Response(buf, {
        status: 206,
        statusText: "Partial Content",
        headers: {
          "Content-Type": mime,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Content-Length": String(buf.byteLength),
          "Cache-Control": "no-store",
        },
      });
    }

    const buf = await blob.arrayBuffer();
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Accept-Ranges": "bytes",
        "Content-Length": String(buf.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) }), {
      status: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("lr-gold-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Serve offline IndexedDB audio with HTTP 206 Range support for iOS AVPlayer
  if (url.pathname.includes("/local-audio/")) {
    event.respondWith(handleLocalAudioRequest(req, url));
    return;
  }

  // Never intercept or cache local server endpoints
  if (
    url.pathname.includes("/api/") ||
    url.pathname.includes("/audio/") ||
    url.pathname.endsWith("/transfer")
  ) {
    return;
  }

  // Cache-First with background revalidation for instant offline/subway launch
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const networkPromise = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;

      if (req.mode === "navigate") {
        const fallback = await cache.match("./index.html");
        if (fallback) return fallback;
      }
      return Response.error();
    })
  );
});
