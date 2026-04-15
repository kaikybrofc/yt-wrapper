export type DownloadMode = "audio" | "video";

export type HttpMethod = "GET" | "POST";

export interface ClientConfig {
  apiBaseUrl?: string;
  apiBaseUrls?: string[];
  timeoutMs?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  retryMaxAttempts?: number;
  retryBackoffMs?: number;
  retryStatusCodes?: number[];
}

export interface ExtractRequest {
  url: string;
  jwt?: string;
}

export interface ExtractResponse {
  meta: {
    vid: string | null;
    title: string | null;
    author: string | null;
    thumbnail: string | null;
    duration: string | null;
    source: string | null;
  };
  formats: {
    video: MediaFormat[];
    audio: MediaFormat[];
  };
}

export interface MediaFormat {
  key: string;
  quality: string | null;
  format: string | null;
  filename: string | null;
  ext: string | null;
  type: "audio" | "video" | string;
  size?: string | null;
  isConverted?: boolean;
  url?: string | null;
}

export interface ConvertRequest {
  vid: string;
  key: string;
  jwt?: string;
}

export interface ConvertResponse {
  status: string;
  vid: string | null;
  bId: string | null;
  downloadUrl: string | null;
  message: string | null;
}

export interface CheckTaskRequest {
  vid: string;
  bId: string;
  jwt?: string;
}

export interface CheckTaskResponse {
  status: string;
  vid: string | null;
  bId: string | null;
  downloadUrl: string | null;
  message: string | null;
}

export interface ConvertByUrlOptions {
  downloadMode: DownloadMode;
  preferredFormat?: string;
  preferredQuality?: string | number;
  pollingIntervalMs?: number;
  timeoutMs?: number;
}

export interface ConvertByUrlResult {
  extract: ExtractResponse;
  convert: ConvertResponse;
  task: CheckTaskResponse;
}
