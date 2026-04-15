import { YtMediaClient } from "../src/index.js";

async function main(): Promise<void> {
  const client = new YtMediaClient();

  const mp3Result = await client.convertToMp3("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
    preferredQuality: "128kbps"
  });

  const mp4Result = await client.convertToMp4("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
    preferredQuality: "720"
  });

  console.log("Titulo:", mp3Result.extract.meta.title);
  console.log("MP3:", mp3Result.task.downloadUrl);
  console.log("MP4:", mp4Result.task.downloadUrl);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
