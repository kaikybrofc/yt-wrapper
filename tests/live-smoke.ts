import { YtMediaClient } from "../src/index.js";

async function run(): Promise<void> {
  const apiBaseUrl = process.env.YT_WRAPPER_API_BASE_URL;
  const client = new YtMediaClient(apiBaseUrl ? { apiBaseUrl } : {});
  const videoUrl = process.env.YT_WRAPPER_TEST_URL ?? "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

  console.log("Testing MP3 flow...");
  const mp3 = await client.convertToMp3(videoUrl, {
    preferredQuality: "128kbps",
    timeoutMs: 180_000,
    pollingIntervalMs: 1_500
  });

  if (!mp3.task.downloadUrl) {
    throw new Error("MP3 flow did not return download URL");
  }

  console.log("MP3 OK:", mp3.task.downloadUrl);

  console.log("Testing MP4 flow...");
  const mp4 = await client.convertToMp4(videoUrl, {
    preferredQuality: "360p",
    timeoutMs: 180_000,
    pollingIntervalMs: 1_500
  });

  if (!mp4.task.downloadUrl) {
    throw new Error("MP4 flow did not return download URL");
  }

  console.log("MP4 OK:", mp4.task.downloadUrl);
  console.log("Live smoke test passed.");
}

run().catch((error) => {
  if (process.env.YT_WRAPPER_API_BASE_URL) {
    console.error("Using API base URL:", process.env.YT_WRAPPER_API_BASE_URL);
  }
  console.error("Live smoke test failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
