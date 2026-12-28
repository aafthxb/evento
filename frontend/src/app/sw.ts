/// <reference lib="webworker" />

import { defaultCache } from "@serwist/next/worker";
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  Serwist,
  type PrecacheEntry,
  type SerwistGlobalConfig,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const PRIVATE_API_PREFIXES = [
  "/api/auth/",
  "/api/roles/",
  "/api/registrations/",
  "/api/certificates/",
  "/api/events/managed",
  "/api/events/eligible-communities",
  "/api/events/by-slug/",
  "/api/communities/directory/",
  "/api/admin/",
  "/api/accounts/",
  "/api/notifications",
  "/api/bug-reports",
  "/api/media/",
];

const PRIVATE_EVENT_SUBROUTE_RE =
  /\/api\/events\/[^/]+\/(attendance|payments|upi-accounts|guests|verification-queue|participants|collaborators|templates|certificates|od-letters|report|registrations)(?:\/|$)/;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Never cache authenticated or private API responses in the Service Worker.
    // Offline QR passes persist in IndexedDB (cleared immediately on sign-out).
    {
      matcher: ({ url, request }) =>
        request.headers.has("authorization") ||
        PRIVATE_API_PREFIXES.some((prefix) => url.pathname.includes(prefix)) ||
        PRIVATE_EVENT_SUBROUTE_RE.test(url.pathname),
      handler: new NetworkOnly(),
    },
    // Keep /tickets and /certificates usable offline
    {
      matcher: ({ url, request }) =>
        request.mode === "navigate" &&
        (url.pathname === "/tickets" || url.pathname === "/certificates"),
      handler: new NetworkFirst({
        cacheName: "passiffy-pages-offline",
        networkTimeoutSeconds: 4,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 8,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    // Cache app icons
    {
      matcher: ({ url }) => url.pathname.startsWith("/icons/"),
      handler: new CacheFirst({
        cacheName: "passiffy-icons",
        plugins: [
          new ExpirationPlugin({
            maxEntries: 16,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    ...defaultCache,
  ],
});

serwist.addEventListeners();
