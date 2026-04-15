import { HttpClient, HttpRequestError } from "./http.js";
import type {
  CheckTaskRequest,
  CheckTaskResponse,
  ClientConfig,
  ConvertByUrlOptions,
  ConvertByUrlResult,
  ConvertRequest,
  ConvertResponse,
  ExtractRequest,
  ExtractResponse,
  MediaFormat
} from "./types.js";

const PATHS = {
  extract: "/extract",
  convert: "/convert",
  checkTask: "/check-task"
} as const;

export class YtMediaClient {
  private readonly http: HttpClient;

  constructor(config: ClientConfig = {}) {
    this.http = new HttpClient(config);
  }

  async extractMedia(request: ExtractRequest): Promise<ExtractResponse> {
    let raw: unknown;
    try {
      raw = await this.http.request<unknown>("POST", PATHS.extract, {
        body: { url: request.url },
        jwt: request.jwt,
        timeoutMs: 200_000,
        fallbackPaths: ["/extract-non-encode"]
      });
    } catch (error) {
      throw mapClientError(error, "extract");
    }

    return normalizeExtractResponse(unwrapPayload(raw));
  }

  async convert(request: ConvertRequest): Promise<ConvertResponse> {
    let raw: unknown;
    try {
      raw = await this.http.request<unknown>("POST", PATHS.convert, {
        body: { vid: request.vid, key: request.key },
        jwt: request.jwt,
        timeoutMs: 20_000
      });
    } catch (error) {
      throw mapClientError(error, "convert");
    }

    return normalizeTaskResponse(unwrapPayload(raw));
  }

  async checkTask(request: CheckTaskRequest): Promise<CheckTaskResponse> {
    const raw = await this.http.request<unknown>("GET", PATHS.checkTask, {
      query: {
        vid: request.vid,
        b_id: request.bId
      },
      jwt: request.jwt,
      timeoutMs: 30_000
    });

    return normalizeTaskResponse(unwrapPayload(raw));
  }

  async convertByUrl(url: string, options: ConvertByUrlOptions): Promise<ConvertByUrlResult> {
    const extract = await this.extractMedia({ url });
    const selected = pickFormat(extract, options);

    if (!extract.meta.vid || !selected.key) {
      throw new Error("Nao foi possivel identificar vid ou key para conversao.");
    }

    const convert = await this.convert({
      vid: extract.meta.vid,
      key: selected.key
    });

    if (!convert.bId) {
      throw new Error(convert.message ?? "Conversao nao retornou b_id para acompanhar tarefa.");
    }

    const pollingIntervalMs = options.pollingIntervalMs ?? 1_500;
    const timeoutMs = options.timeoutMs ?? 180_000;
    const startedAt = Date.now();

    while (true) {
      const task = await this.checkTask({
        vid: extract.meta.vid,
        bId: convert.bId
      });

      if (task.status === "completed" && task.downloadUrl) {
        return { extract, convert, task };
      }

      if (["failed", "error", "not_found"].includes(task.status)) {
        throw new Error(task.message ?? `Falha ao processar tarefa (status: ${task.status}).`);
      }

      if (Date.now() - startedAt > timeoutMs) {
        throw new Error("Tempo limite excedido aguardando processamento da tarefa.");
      }

      await sleep(pollingIntervalMs);
    }
  }

  async convertToMp4(
    url: string,
    options: Omit<ConvertByUrlOptions, "downloadMode" | "preferredFormat"> = {}
  ): Promise<ConvertByUrlResult> {
    return this.convertByUrl(url, {
      ...options,
      downloadMode: "video",
      preferredFormat: "mp4"
    });
  }

  async convertToMp3(
    url: string,
    options: Omit<ConvertByUrlOptions, "downloadMode" | "preferredFormat"> = {}
  ): Promise<ConvertByUrlResult> {
    return this.convertByUrl(url, {
      ...options,
      downloadMode: "audio",
      preferredFormat: "mp3"
    });
  }
}

function unwrapPayload(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") {
    return raw;
  }

  const data = raw as Record<string, unknown>;

  if (data.success === true && data.data) {
    return data.data;
  }

  if (data.status === "ok" && data.data) {
    return data.data;
  }

  return data;
}

function normalizeExtractResponse(raw: unknown): ExtractResponse {
  const source = asRecord(raw);
  const links = asRecord(source.convert_links);

  const videoLinks = Array.isArray(links.video) ? links.video : [];
  const audioLinks = Array.isArray(links.audio) ? links.audio : [];

  return {
    meta: {
      vid: asString(source.vid),
      title: asString(source.title),
      author: asString(source.author),
      thumbnail: asString(source.thumbnail),
      duration: asString(source.vduration),
      source: asString(source.extractor)
    },
    formats: {
      video: videoLinks.map(normalizeFormat),
      audio: audioLinks.map(normalizeFormat)
    }
  };
}

function normalizeFormat(raw: unknown): MediaFormat {
  const item = asRecord(raw);

  return {
    key: asString(item.key) ?? "",
    quality: asString(item.quality),
    format: asString(item.format),
    filename: asString(item.filename),
    ext: asString(item.ext),
    type: asString(item.type) ?? "unknown",
    size: asString(item.size),
    isConverted: Boolean(item.url),
    url: asString(item.url)
  };
}

function normalizeTaskResponse(raw: unknown): CheckTaskResponse {
  const source = asRecord(raw);
  const status = asString(source.c_status) ?? asString(source.status) ?? "unknown";
  const isCompleted = status === "completed";

  return {
    status,
    vid: asString(source.vid),
    bId: isCompleted ? null : asString(source.b_id) ?? asString(source.bId),
    downloadUrl: isCompleted ? asString(source.dlink) ?? asString(source.d_url) : asString(source.d_url),
    message: asString(source.mess) ?? asString(source.message)
  };
}

function pickFormat(extract: ExtractResponse, options: ConvertByUrlOptions): MediaFormat {
  const list = options.downloadMode === "audio" ? extract.formats.audio : extract.formats.video;

  if (list.length === 0) {
    throw new Error(`Nenhum formato disponivel para modo ${options.downloadMode}.`);
  }

  const preferred = list.find((item) => {
    const matchFormat = options.preferredFormat
      ? matchesFormat(item, options.preferredFormat)
      : true;

    const matchQuality = options.preferredQuality
      ? matchesQuality(item.quality, options.preferredQuality)
      : true;

    return matchFormat && matchQuality;
  });

  return preferred ?? list[0];
}

function matchesFormat(item: MediaFormat, expected: string): boolean {
  const normalizedExpected = expected.trim().toLowerCase();
  if (!normalizedExpected) {
    return true;
  }

  const candidates = [item.format, item.ext, item.filename]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase());

  return candidates.some((value) => value.includes(normalizedExpected));
}

function matchesQuality(actual: string | null, expected: string | number): boolean {
  if (actual === null) {
    return false;
  }

  const normalize = (value: string): string => value.toLowerCase().replace(/[^0-9a-z]/g, "");
  const normalizedActual = normalize(actual);
  const normalizedExpected = normalize(String(expected));

  return normalizedActual === normalizedExpected || normalizedActual.includes(normalizedExpected);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }

  return {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function mapClientError(error: unknown, stage: "extract" | "convert"): Error {
  if (error instanceof HttpRequestError) {
    const message = error.message.toLowerCase();

    if (message.includes("captcha_or_jwt_required") || message.includes("captcha_token")) {
      return new Error(
        "A API exige captcha/jwt para esta acao. Forneca um token valido antes de continuar."
      );
    }

    if ([502, 503, 504].includes(error.status)) {
      return new Error(
        `Servico temporariamente indisponivel no passo ${stage}. Tente novamente em instantes.`
      );
    }
  }

  if (error instanceof Error) {
    return error;
  }

  return new Error(String(error));
}
