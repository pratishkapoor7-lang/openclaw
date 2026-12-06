const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

/** True for a public YouTube watch, short, shorts, live or embed link that a provider can fetch itself. */
export function isYouTubeVideoUrl(value: string): boolean {
  const url = URL.parse(value.trim());
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return false;
  }
  if (host === "youtu.be") {
    return url.pathname.length > 1;
  }
  if (url.pathname === "/watch") {
    return url.searchParams.has("v");
  }
  return /^\/(shorts|live|embed)\/[\w-]+/.test(url.pathname);
}
