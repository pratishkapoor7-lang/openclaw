import { describe, expect, it } from "vitest";
import { isYouTubeVideoUrl } from "./youtube-url.js";

describe("isYouTubeVideoUrl", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.youtube.com/shorts/abc_DEF-123",
    "https://www.youtube.com/live/abc_DEF-123",
    "https://www.youtube.com/embed/abc_DEF-123",
  ])("accepts %s", (url) => {
    expect(isYouTubeVideoUrl(url)).toBe(true);
  });

  it.each([
    "https://www.youtube.com/",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/@channel",
    "https://youtu.be/",
    "https://notyoutube.com/watch?v=abc",
    "https://youtube.com.evil.example/watch?v=abc",
    "https://example.com/clip.mp4",
    "ftp://www.youtube.com/watch?v=abc",
    "/tmp/clip.mp4",
  ])("rejects %s", (url) => {
    expect(isYouTubeVideoUrl(url)).toBe(false);
  });
});
