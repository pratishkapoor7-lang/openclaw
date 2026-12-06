import type {
  AudioTranscriptionRequest,
  AudioTranscriptionResult,
  MediaUnderstandingProvider,
  VideoDescriptionRequest,
  VideoDescriptionResult,
  VideoUrlDescriptionRequest,
} from "openclaw/plugin-sdk/media-understanding";
import {
  assertOkOrThrowProviderError,
  postJsonRequest,
  readProviderJsonResponse,
  type ProviderRequestTransportOverrides,
} from "openclaw/plugin-sdk/provider-http";
import type { GoogleGenerateContentResponse } from "./generate-content-response.js";
import {
  createGoogleMediaUnderstandingProviderMetadata,
  GOOGLE_MEDIA_UNDERSTANDING_DEFAULT_MODELS,
} from "./generation-provider-metadata.js";
import { resolveGoogleGenerativeAiHttpRequestConfig } from "./http-request.js";
import { normalizeGoogleModelId } from "./model-id.js";
import {
  deleteGoogleFile,
  GOOGLE_INLINE_VIDEO_MAX_BYTES,
  uploadGoogleVideoFile,
} from "./video-files-api.js";

const DEFAULT_GOOGLE_AUDIO_PROMPT = "Transcribe the audio.";
const DEFAULT_GOOGLE_VIDEO_PROMPT = "Describe the video.";

type GeminiMedia =
  | { kind: "buffer"; buffer: Buffer; mime?: string; fileName?: string }
  | { kind: "url"; url: string };

async function generateGeminiMediaText(params: {
  media: GeminiMedia;
  apiKey: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  request?: ProviderRequestTransportOverrides;
  model?: string;
  prompt?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  defaultModel: string;
  defaultPrompt: string;
  defaultMime: string;
  httpErrorLabel: string;
  missingTextError: string;
}): Promise<{ text: string; model: string }> {
  const fetchFn = params.fetchFn ?? fetch;
  const requestedModel = params.model?.trim();
  const model = requestedModel ? normalizeGoogleModelId(requestedModel) : params.defaultModel;
  const { baseUrl, allowPrivateNetwork, headers, dispatcherPolicy } =
    resolveGoogleGenerativeAiHttpRequestConfig({
      apiKey: params.apiKey,
      baseUrl: params.baseUrl,
      headers: params.headers,
      request: params.request,
      capability: params.defaultMime.startsWith("audio/") ? "audio" : "video",
      transport: "media-understanding",
    });
  const url = `${baseUrl}/models/${model}:generateContent`;

  const prompt = params.prompt?.trim() || params.defaultPrompt;
  const filesRequest = {
    baseUrl,
    headers,
    allowPrivateNetwork,
    dispatcherPolicy,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    fetchFn,
  };

  // Gemini accepts a YouTube URL as file_data; larger local videos go through the Files API
  // because an inline request is capped near 20 MB.
  let uploadedFileName: string | undefined;
  try {
    let mediaPart: Record<string, unknown>;
    if (params.media.kind === "url") {
      mediaPart = { file_data: { file_uri: params.media.url } };
    } else if (
      params.defaultMime.startsWith("video/") &&
      params.media.buffer.byteLength > GOOGLE_INLINE_VIDEO_MAX_BYTES
    ) {
      const uploaded = await uploadGoogleVideoFile({
        ...filesRequest,
        buffer: params.media.buffer,
        mime: params.media.mime ?? params.defaultMime,
        displayName: params.media.fileName || "video",
      });
      uploadedFileName = uploaded.name;
      mediaPart = { file_data: { mime_type: uploaded.mimeType, file_uri: uploaded.uri } };
    } else {
      mediaPart = {
        inline_data: {
          mime_type: params.media.mime ?? params.defaultMime,
          data: params.media.buffer.toString("base64"),
        },
      };
    }

    const { response: res, release } = await postJsonRequest({
      url,
      headers,
      body: { contents: [{ role: "user", parts: [{ text: prompt }, mediaPart] }] },
      timeoutMs: params.timeoutMs,
      ...(params.signal ? { signal: params.signal } : {}),
      fetchFn,
      allowPrivateNetwork,
      dispatcherPolicy,
    });
    try {
      await assertOkOrThrowProviderError(res, params.httpErrorLabel, { requestHeaders: headers });

      const payload = await readProviderJsonResponse<GoogleGenerateContentResponse>(
        res,
        params.httpErrorLabel,
        { requestHeaders: headers },
      );
      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((part) => part?.text?.trim())
        .filter(Boolean)
        .join("\n");
      if (!text) {
        throw new Error(params.missingTextError);
      }
      return { text, model };
    } finally {
      await release();
    }
  } finally {
    if (uploadedFileName) {
      await deleteGoogleFile(filesRequest, uploadedFileName);
    }
  }
}

export async function transcribeGeminiAudio(
  params: AudioTranscriptionRequest,
): Promise<AudioTranscriptionResult> {
  const language = params.language?.trim();
  return await generateGeminiMediaText({
    ...params,
    media: { kind: "buffer", buffer: params.buffer, mime: params.mime },
    prompt: language
      ? `${params.prompt?.trim() || DEFAULT_GOOGLE_AUDIO_PROMPT}\nTranscription language: ${language}.`
      : params.prompt,
    defaultModel: GOOGLE_MEDIA_UNDERSTANDING_DEFAULT_MODELS.audio,
    defaultPrompt: DEFAULT_GOOGLE_AUDIO_PROMPT,
    defaultMime: "audio/wav",
    httpErrorLabel: "Audio transcription failed",
    missingTextError: "Audio transcription response missing text",
  });
}

export async function describeGeminiVideo(
  params: VideoDescriptionRequest,
): Promise<VideoDescriptionResult> {
  return await generateGeminiMediaText({
    ...params,
    media: {
      kind: "buffer",
      buffer: params.buffer,
      mime: params.mime,
      fileName: params.fileName,
    },
    defaultModel: GOOGLE_MEDIA_UNDERSTANDING_DEFAULT_MODELS.video,
    defaultPrompt: DEFAULT_GOOGLE_VIDEO_PROMPT,
    defaultMime: "video/mp4",
    httpErrorLabel: "Video description failed",
    missingTextError: "Video description response missing text",
  });
}

/** Analyzes a YouTube video by URL; Gemini fetches it, so nothing is downloaded locally. */
export async function describeGeminiVideoUrl(
  params: VideoUrlDescriptionRequest,
): Promise<VideoDescriptionResult> {
  return await generateGeminiMediaText({
    ...params,
    media: { kind: "url", url: params.url },
    defaultModel: GOOGLE_MEDIA_UNDERSTANDING_DEFAULT_MODELS.video,
    defaultPrompt: DEFAULT_GOOGLE_VIDEO_PROMPT,
    defaultMime: "video/mp4",
    httpErrorLabel: "Video description failed",
    missingTextError: "Video description response missing text",
  });
}

export const googleMediaUnderstandingProvider = {
  ...createGoogleMediaUnderstandingProviderMetadata(),
  transcribeAudio: transcribeGeminiAudio,
  describeVideo: describeGeminiVideo,
  describeVideoUrl: describeGeminiVideoUrl,
} satisfies MediaUnderstandingProvider;
