import type { TesseraEvent } from './types';

export const TESSERA_PUBLIC_ORIGIN = 'https://tickets.jvs.org.uk';

const TESSERA_API_BASE = `${TESSERA_PUBLIC_ORIGIN}/api`;

/** Bust this tag from `/api/revalidate-events` so marketing pages refetch Tessera JSON (cover images, etc.). */
export const TESSERA_EVENTS_CACHE_TAG = 'tessera-events';

const FETCH_TIMEOUT_MS = 6000;
const FETCH_RETRIES = 1;

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  retries: number,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const response = await fetch(url, { ...init, signal: controller.signal });
        return response;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        // small backoff before the single retry
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  throw lastError ?? new Error('fetch failed');
}

export async function fetchTesseraEvents(): Promise<TesseraEvent[]> {
  try {
    const response = await fetchWithTimeoutAndRetry(
      `${TESSERA_API_BASE}/events`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        next: {
          tags: [TESSERA_EVENTS_CACHE_TAG],
          revalidate: 60,
        },
      } as RequestInit,
      FETCH_RETRIES,
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch events: ${response.status} ${response.statusText}`);
    }

    const events = await response.json();
    return events;
  } catch (error) {
    // Degrade gracefully: the event sections render empty rather than blowing up the page.
    console.error('Error fetching events from Tessera API:', error);
    return [];
  }
}

export async function fetchTesseraEventById(id: number): Promise<TesseraEvent | null> {
  try {
    const allEvents = await fetchTesseraEvents();
    const event = allEvents.find((e) => e.id === id);
    return event || null;
  } catch (error) {
    console.error('Error fetching event from Tessera API:', error);
    return null;
  }
}

/**
 * Resolve an event from a URL segment: numeric id (main event or event-date id), or Tessera slug string.
 */
export async function resolveTesseraEventFromPathSegment(
  segment: string,
): Promise<TesseraEvent | null> {
  try {
    const allEvents = await fetchTesseraEvents();
    const n = parseInt(segment, 10);
    if (!Number.isNaN(n)) {
      let event = allEvents.find((e) => e.dates?.some((d) => d.id === n));
      if (!event) {
        event = allEvents.find((e) => e.id === n);
      }
      return event || null;
    }
    if (!segment.trim()) {
      return null;
    }
    return allEvents.find((e) => e.slug === segment) || null;
  } catch (error) {
    console.error('Error resolving Tessera event from path segment:', error);
    return null;
  }
}
