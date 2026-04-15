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

    const routeKey = Object.keys(routes).find((key) => url.includes(key));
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
