import test from "node:test";
import assert from "node:assert/strict";

import { YtMediaClient } from "../src/index.js";

type MockResponse = {
  status?: number;
  body: unknown;
};

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload)
  } as Response;
}

function createFetchMock(routes: Record<string, MockResponse[]>) {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];

  const fetchMock: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;

    calls.push({ url, method, body });

    const routeKey = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((key) => url.includes(key));
    if (!routeKey) {
      throw new Error(`No mock route for URL: ${url}`);
    }

    const next = routes[routeKey].shift();
    if (!next) {
      throw new Error(`No mock response left for route: ${routeKey}`);
    }

    return jsonResponse(next.body, next.status ?? 200);
  };

  return { fetchMock, calls };
}

test("convertToMp3 selects audio format and finishes with download URL", async () => {
  const { fetchMock, calls } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-audio",
            title: "Audio title",
            convert_links: {
              audio: [
                { key: "audio-opus", quality: "128kbps", format: "opus", ext: "opus", type: "audio" },
                { key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }
              ],
              video: [{ key: "video-mp4", quality: "720p", format: "mp4", ext: "mp4", type: "video" }]
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-audio", b_id: "task-audio" } }],
    "/check-task": [
      { body: { c_status: "processing", vid: "vid-audio", b_id: "task-audio" } },
      { body: { c_status: "completed", vid: "vid-audio", dlink: "https://cdn.local/audio.mp3" } }
    ]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });
  const result = await client.convertToMp3("https://youtube.com/watch?v=audio", {
    preferredQuality: "128kbps",
    pollingIntervalMs: 0,
    timeoutMs: 5_000
  });

  assert.equal(result.task.status, "completed");
  assert.equal(result.task.downloadUrl, "https://cdn.local/audio.mp3");

  const convertCall = calls.find((call) => call.url.includes("/convert"));
  assert.ok(convertCall);
  assert.equal(convertCall.body?.key, "audio-mp3");
});

test("convertToMp4 selects mp4 video format by quality and finishes", async () => {
  const { fetchMock, calls } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-video",
            title: "Video title",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: [
                { key: "video-webm", quality: "720p", format: "webm", ext: "webm", type: "video" },
                { key: "video-mp4", quality: "720p", format: "mp4", ext: "mp4", type: "video" }
              ]
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-video", b_id: "task-video" } }],
    "/check-task": [{ body: { c_status: "completed", vid: "vid-video", dlink: "https://cdn.local/video.mp4" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });
  const result = await client.convertToMp4("https://youtube.com/watch?v=video", {
    preferredQuality: 720,
    pollingIntervalMs: 0,
    timeoutMs: 5_000
  });

  assert.equal(result.task.status, "completed");
  assert.equal(result.task.downloadUrl, "https://cdn.local/video.mp4");

  const convertCall = calls.find((call) => call.url.includes("/convert"));
  assert.ok(convertCall);
  assert.equal(convertCall.body?.key, "video-mp4");
});

test("falls back to first video format when preferred format/quality are unavailable", async () => {
  const { fetchMock, calls } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-fallback",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: [
                { key: "video-webm-first", quality: "360p", format: "webm", ext: "webm", type: "video" },
                { key: "video-mp4-second", quality: "720p", format: "mp4", ext: "mp4", type: "video" }
              ]
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-fallback", b_id: "task-fallback" } }],
    "/check-task": [{ body: { c_status: "completed", vid: "vid-fallback", dlink: "https://cdn.local/video.webm" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });
  const result = await client.convertByUrl("https://youtube.com/watch?v=fallback", {
    downloadMode: "video",
    preferredFormat: "avi",
    preferredQuality: "1080p",
    pollingIntervalMs: 0,
    timeoutMs: 5_000
  });

  assert.equal(result.task.status, "completed");

  const convertCall = calls.find((call) => call.url.includes("/convert"));
  assert.ok(convertCall);
  assert.equal(convertCall.body?.key, "video-webm-first");
});

test("throws when no formats are available for selected mode", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-no-audio",
            convert_links: {
              audio: [],
              video: [{ key: "video-mp4", quality: "720p", format: "mp4", ext: "mp4", type: "video" }]
            }
          }
        }
      }
    ]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=noaudio", {
        pollingIntervalMs: 0,
        timeoutMs: 5_000
      }),
    /Nenhum formato disponivel para modo audio/
  );
});

test("throws when extract response does not provide video id", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=missingvid", {
        pollingIntervalMs: 0,
        timeoutMs: 5_000
      }),
    /Nao foi possivel identificar vid ou key/
  );
});

test("throws when convert does not return b_id", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-no-bid",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-no-bid", mess: "missing task id" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=nobid", {
        pollingIntervalMs: 0,
        timeoutMs: 5_000
      }),
    /missing task id/
  );
});

test("throws when check-task returns failed status", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-failed",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-failed", b_id: "task-failed" } }],
    "/check-task": [{ body: { c_status: "failed", vid: "vid-failed", mess: "Conversion failed upstream" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=failed", {
        pollingIntervalMs: 0,
        timeoutMs: 5_000
      }),
    /Conversion failed upstream/
  );
});

test("throws timeout when task keeps processing", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-timeout",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-timeout", b_id: "task-timeout" } }],
    "/check-task": [
      { body: { c_status: "processing", vid: "vid-timeout", b_id: "task-timeout" } },
      { body: { c_status: "processing", vid: "vid-timeout", b_id: "task-timeout" } },
      { body: { c_status: "processing", vid: "vid-timeout", b_id: "task-timeout" } }
    ]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=timeout", {
        pollingIntervalMs: 2,
        timeoutMs: 1
      }),
    /Tempo limite excedido/
  );
});

test("uses extract fallback path when /extract fails", async () => {
  const { fetchMock, calls } = createFetchMock({
    "/extract": [{ status: 502, body: { message: "bad gateway" } }],
    "/extract-non-encode": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-fallback-extract",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-fallback-extract", b_id: "task-ok" } }],
    "/check-task": [{ body: { c_status: "completed", vid: "vid-fallback-extract", dlink: "https://cdn.local/a.mp3" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock, retryMaxAttempts: 1 });
  const result = await client.convertToMp3("https://youtube.com/watch?v=fallback-extract", {
    pollingIntervalMs: 0,
    timeoutMs: 5_000
  });

  assert.equal(result.task.status, "completed");
  assert.ok(calls.some((call) => call.url.includes("/extract")));
  assert.ok(calls.some((call) => call.url.includes("/extract-non-encode")));
});

test("retries transient 502 before succeeding", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      { status: 502, body: { message: "bad gateway" } },
      {
        body: {
          success: true,
          data: {
            vid: "vid-retry",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [{ body: { c_status: "processing", vid: "vid-retry", b_id: "task-retry" } }],
    "/check-task": [{ body: { c_status: "completed", vid: "vid-retry", dlink: "https://cdn.local/retry.mp3" } }]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock, retryMaxAttempts: 2, retryBackoffMs: 0 });
  const result = await client.convertToMp3("https://youtube.com/watch?v=retry", {
    pollingIntervalMs: 0,
    timeoutMs: 5_000
  });

  assert.equal(result.task.downloadUrl, "https://cdn.local/retry.mp3");
});

test("returns friendly message when API requires captcha/jwt", async () => {
  const { fetchMock } = createFetchMock({
    "/extract": [
      {
        body: {
          success: true,
          data: {
            vid: "vid-captcha",
            convert_links: {
              audio: [{ key: "audio-mp3", quality: "128kbps", format: "mp3", ext: "mp3", type: "audio" }],
              video: []
            }
          }
        }
      }
    ],
    "/convert": [
      {
        status: 403,
        body: {
          success: false,
          data: {
            status: "error",
            reason: "captcha_or_jwt_required",
            message: "This endpoint requires either a valid captcha_token or Authorization JWT header"
          }
        }
      }
    ]
  });

  const client = new YtMediaClient({ fetchImpl: fetchMock, retryMaxAttempts: 1 });

  await assert.rejects(
    () =>
      client.convertToMp3("https://youtube.com/watch?v=captcha", {
        pollingIntervalMs: 0,
        timeoutMs: 5_000
      }),
    /exige captcha\/jwt/i
  );
});
