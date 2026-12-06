import {
  assertOkOrThrowProviderError,
  fetchWithTimeoutGuarded,
  postJsonRequest,
  postMultipartRequest,
  readProviderJsonResponse,
  type resolveProviderHttpRequestConfig,
} from "openclaw/plugin-sdk/provider-http";

/** Gemini rejects inline requests over 20 MB total; leave room for base64 growth and the prompt. */
export const GOOGLE_INLINE_VIDEO_MAX_BYTES = 14 * 1024 * 1024;

const FILE_POLL_INTERVAL_MS = 2_000;

type GoogleHttpConfig = ReturnType<typeof resolveProviderHttpRequestConfig>;

type GoogleFileResource = {
  name?: string;
  uri?: string;
  mimeType?: string;
  state?: string;
  error?: { message?: string };
};

export type GoogleUploadedFile = { name: string; uri: string; mimeType: string };

type GoogleFilesRequest = Pick<
  GoogleHttpConfig,
  "baseUrl" | "headers" | "allowPrivateNetwork" | "dispatcherPolicy"
> & {
  timeoutMs: number;
  signal?: AbortSignal;
  fetchFn: typeof fetch;
};

function guardOptions(req: GoogleFilesRequest) {
  return {
    allowPrivateNetwork: req.allowPrivateNetwork,
    dispatcherPolicy: req.dispatcherPolicy,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** Uploads a video through the Gemini Files API and waits until Google finishes processing it. */
export async function uploadGoogleVideoFile(
  req: GoogleFilesRequest & { buffer: Buffer; mime: string; displayName: string },
): Promise<GoogleUploadedFile> {
  const uploadBase = req.baseUrl.replace(/\/v1(beta)?\/?$/, "/upload/v1$1");
  const startHeaders = new Headers(req.headers);
  startHeaders.set("X-Goog-Upload-Protocol", "resumable");
  startHeaders.set("X-Goog-Upload-Command", "start");
  startHeaders.set("X-Goog-Upload-Header-Content-Length", String(req.buffer.byteLength));
  startHeaders.set("X-Goog-Upload-Header-Content-Type", req.mime);
  const start = await postJsonRequest({
    url: `${uploadBase}/files`,
    headers: startHeaders,
    body: { file: { display_name: req.displayName } },
    timeoutMs: req.timeoutMs,
    ...(req.signal ? { signal: req.signal } : {}),
    fetchFn: req.fetchFn,
    ...guardOptions(req),
  });
  let uploadUrl: string | null;
  try {
    await assertOkOrThrowProviderError(start.response, "Video upload failed", {
      requestHeaders: startHeaders,
    });
    uploadUrl = start.response.headers.get("x-goog-upload-url");
  } finally {
    await start.release();
  }
  if (!uploadUrl) {
    throw new Error("Video upload failed: Google returned no upload URL");
  }

  const sendHeaders = new Headers(req.headers);
  sendHeaders.set("X-Goog-Upload-Command", "upload, finalize");
  sendHeaders.set("X-Goog-Upload-Offset", "0");
  sendHeaders.set("Content-Type", req.mime);
  const sent = await postMultipartRequest({
    url: uploadUrl,
    headers: sendHeaders,
    body: new Blob([new Uint8Array(req.buffer)], { type: req.mime }),
    timeoutMs: req.timeoutMs,
    ...(req.signal ? { signal: req.signal } : {}),
    fetchFn: req.fetchFn,
    ...guardOptions(req),
  });
  let file: GoogleFileResource | undefined;
  try {
    await assertOkOrThrowProviderError(sent.response, "Video upload failed", {
      requestHeaders: sendHeaders,
    });
    file = (
      await readProviderJsonResponse<{ file?: GoogleFileResource }>(
        sent.response,
        "Video upload failed",
        { requestHeaders: sendHeaders },
      )
    ).file;
  } finally {
    await sent.release();
  }

  const deadline = Date.now() + req.timeoutMs;
  while (file?.state === "PROCESSING") {
    if (Date.now() >= deadline) {
      throw new Error("Video upload failed: Google is still processing the file");
    }
    await sleep(FILE_POLL_INTERVAL_MS, req.signal);
    const polled = await fetchWithTimeoutGuarded(
      `${req.baseUrl}/${file.name}`,
      { method: "GET", headers: req.headers, ...(req.signal ? { signal: req.signal } : {}) },
      req.timeoutMs,
      req.fetchFn,
      guardOptions(req),
    );
    try {
      await assertOkOrThrowProviderError(polled.response, "Video processing check failed", {
        requestHeaders: req.headers,
      });
      file = await readProviderJsonResponse<GoogleFileResource>(
        polled.response,
        "Video processing check failed",
        { requestHeaders: req.headers },
      );
    } finally {
      await polled.release();
    }
  }
  if (!file?.name || !file.uri || file.state === "FAILED") {
    throw new Error(
      `Video upload failed: ${file?.error?.message ?? "Google could not process the file"}`,
    );
  }
  return { name: file.name, uri: file.uri, mimeType: file.mimeType ?? req.mime };
}

/** Best-effort cleanup; Google also expires uploaded files after 48 hours. */
export async function deleteGoogleFile(req: GoogleFilesRequest, name: string): Promise<void> {
  try {
    const deleted = await fetchWithTimeoutGuarded(
      `${req.baseUrl}/${name}`,
      { method: "DELETE", headers: req.headers },
      req.timeoutMs,
      req.fetchFn,
      guardOptions(req),
    );
    await deleted.release();
  } catch {
    // The file expires on its own.
  }
}
