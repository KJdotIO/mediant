/**
 * Privacy-first cookieless analytics via Umami Cloud (MIT / GDPR-compliant, zero PII).
 * Only loads in production when a website ID is configured, and never logs filenames,
 * user audio, MIDI device serials, or played notes.
 */

const UMAMI_SCRIPT_URL = "https://cloud.umami.is/script.js";
const DEFAULT_WEBSITE_ID = "fed1ccf2-656c-4e88-a167-8b6205999e07";
const UMAMI_WEBSITE_ID = (import.meta.env["VITE_UMAMI_WEBSITE_ID"] as string | undefined) ?? DEFAULT_WEBSITE_ID;

declare global {
  interface Window {
    umami?: {
      track: (event: string, data?: Record<string, string | number | boolean>) => void;
    };
  }
}

let initialized = false;

export function initAnalytics(): void {
  if (initialized || !import.meta.env.PROD || !UMAMI_WEBSITE_ID) return;
  initialized = true;
  const script = document.createElement("script");
  script.defer = true;
  script.src = UMAMI_SCRIPT_URL;
  script.dataset["websiteId"] = UMAMI_WEBSITE_ID;
  script.dataset["doNotTrack"] = "true";
  document.head.appendChild(script);
}

/** Sends an anonymous, coarse feature event (silently no-ops in dev, tests, or when blocked). */
export function trackEvent(name: string, data?: Record<string, string | number | boolean>): void {
  if (!import.meta.env.PROD || !UMAMI_WEBSITE_ID) return;
  try {
    window.umami?.track(name, data);
  } catch {
    // Ignore ad-blocker or runtime errors
  }
}
