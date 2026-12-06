import { installPinnedHostnameTestHooks } from "openclaw/plugin-sdk/test-media-understanding";
import { expect, it } from "vitest";
import { describeGeminiVideo, describeGeminiVideoUrl } from "./media-understanding-provider.js";
import { GOOGLE_INLINE_VIDEO_MAX_BYTES } from "./video-files-api.js";

installPinnedHostnameTestHooks();

const origin = "https://generativelanguage.googleapis.com";
const answer = { candidates: [{ content: { parts: [{ text: "A cat jumps." }] } }] };

type Call = { url: string; method: string; headers: Headers; body: unknown };

function createRoutedFetch(fileStates: string[] = ["ACTIVE"]) {
  const calls: Call[] = [];
  const states = [...fileStates];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, headers: new Headers(init?.headers), body: init?.body });
    const json = (value: unknown, headers?: Record<string, string>) =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { "content-type": "application/json", ...headers },
      });
    if (url === `${origin}/upload/v1beta/files`) {
      return json({}, { "x-goog-upload-url": `${origin}/upload/session/abc` });
    }
    if (url === `${origin}/upload/session/abc`) {
      return json({
        file: {
          name: "files/abc",
          uri: `${origin}/v1beta/files/abc`,
          mimeType: "video/mp4",
          state: states.shift() ?? "ACTIVE",
        },
      });
    }
    if (url === `${origin}/v1beta/files/abc`) {
      return method === "DELETE"
        ? json({})
        : json({
            name: "files/abc",
            uri: url,
            mimeType: "video/mp4",
            state: states.shift() ?? "ACTIVE",
          });
    }
    return json(answer);
  }) as typeof fetch;
  return { fetchFn, calls };
}

const generateCall = (calls: Call[]) => calls.find((call) => call.url.includes(":generateContent"));

it("sends small videos inline without touching the Files API", async () => {
  const { fetchFn, calls } = createRoutedFetch();
  await describeGeminiVideo({
    buffer: Buffer.from("tiny"),
    fileName: "clip.mp4",
    apiKey: "k",
    timeoutMs: 5000,
    fetchFn,
  });
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0]?.body)).contents[0].parts[1]).toHaveProperty("inline_data");
});

it("uploads large videos through the Files API, then deletes the file", async () => {
  const { fetchFn, calls } = createRoutedFetch(["ACTIVE"]);
  const result = await describeGeminiVideo({
    buffer: Buffer.alloc(GOOGLE_INLINE_VIDEO_MAX_BYTES + 1),
    fileName: "big.mp4",
    mime: "video/mp4",
    apiKey: "k",
    timeoutMs: 5000,
    fetchFn,
  });
  expect(result.text).toBe("A cat jumps.");
  expect(calls.map((call) => `${call.method} ${call.url.replace(origin, "")}`)).toEqual([
    "POST /upload/v1beta/files",
    "POST /upload/session/abc",
    `POST /v1beta/models/gemini-3-flash-preview:generateContent`,
    "DELETE /v1beta/files/abc",
  ]);
  expect(calls[0]?.headers.get("x-goog-upload-header-content-length")).toBe(
    String(GOOGLE_INLINE_VIDEO_MAX_BYTES + 1),
  );
  expect(calls[1]?.headers.get("x-goog-upload-command")).toBe("upload, finalize");
  expect(JSON.parse(String(generateCall(calls)?.body)).contents[0].parts[1]).toEqual({
    file_data: { mime_type: "video/mp4", file_uri: `${origin}/v1beta/files/abc` },
  });
});

it("still deletes the uploaded file when generation fails", async () => {
  const { fetchFn, calls } = createRoutedFetch();
  const failing = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes(":generateContent")
      ? new Response("{}", { status: 500 })
      : fetchFn(input, init)) as typeof fetch;
  await expect(
    describeGeminiVideo({
      buffer: Buffer.alloc(GOOGLE_INLINE_VIDEO_MAX_BYTES + 1),
      fileName: "big.mp4",
      apiKey: "k",
      timeoutMs: 5000,
      fetchFn: failing,
    }),
  ).rejects.toThrow();
  expect(calls.at(-1)).toMatchObject({ method: "DELETE" });
});

it("passes a YouTube URL to Gemini as file_data without uploading", async () => {
  const { fetchFn, calls } = createRoutedFetch();
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const result = await describeGeminiVideoUrl({
    url,
    prompt: "Summarize.",
    apiKey: "k",
    timeoutMs: 5000,
    fetchFn,
  });
  expect(result.text).toBe("A cat jumps.");
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0]?.body)).contents[0].parts).toEqual([
    { text: "Summarize." },
    { file_data: { file_uri: url } },
  ]);
});
