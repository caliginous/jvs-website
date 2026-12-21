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

export interface ResolvedTesseraEvent {
  event: TesseraEvent;
  requestedDateId: number | null;
  ambiguous: boolean;
  candidates: TesseraEvent[];
}

export type TesseraBookingTarget =
  | { kind: 'booking'; dateId: number; href: string }
  | { kind: 'chooser'; href: string };

function findNextDateEntry(event: TesseraEvent) {
  if (!event.nextDate || !event.dates?.length) return null;
  const targetMs = Date.parse(event.nextDate);
  if (Number.isNaN(targetMs)) return null;
  return (
    event.dates.find((d) => d.date != null && Date.parse(d.date) === targetMs) ?? null
  );
}

/** True when an explicit occurrence id refers to a date other than the feed's nextDate summary. */
export function isRequestedDateDifferentFromNext(
  event: TesseraEvent,
  requestedDateId: number | null,
): boolean {
  if (requestedDateId == null) return false;
  const nextEntry = findNextDateEntry(event);
  return nextEntry ? nextEntry.id !== requestedDateId : true;
}

/**
 * Compute a safe booking destination for an event. Never substitutes the parent
 * event id as a booking date id; falls back to the Tessera event chooser page
 * whenever a specific occurrence cannot be determined unambiguously.
 */
export function getTesseraBookingTarget(
  event: TesseraEvent,
  requestedDateId?: number | null,
): TesseraBookingTarget {
  if (
    requestedDateId != null &&
    event.dates?.some((d) => d.id === requestedDateId)
  ) {
    return {
      kind: 'booking',
      dateId: requestedDateId,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${requestedDateId}`,
    };
  }

  const nextEntry = findNextDateEntry(event);
  if (nextEntry) {
    return {
      kind: 'booking',
      dateId: nextEntry.id,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${nextEntry.id}`,
    };
  }

  if (event.dates?.length === 1 && event.dates[0].id != null) {
    return {
      kind: 'booking',
      dateId: event.dates[0].id,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${event.dates[0].id}`,
    };
  }

  const safeSegment = encodeURIComponent(event.slug ?? String(event.id));
  return {
    kind: 'chooser',
    href: event.url || `${TESSERA_PUBLIC_ORIGIN}/events/${safeSegment}`,
  };
}

/**
 * Resolve an event (and any explicitly requested occurrence id) from a URL segment.
 * Exact full slugs are always matched before purely numeric IDs, and collisions
 * between a parent event ID and another event's date ID are flagged as ambiguous.
 */
export async function resolveTesseraEventTargetFromPathSegment(
  segment: string,
): Promise<ResolvedTesseraEvent | null> {
  const trimmed = segment.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const allEvents = await fetchTesseraEvents();

    const slugMatch = allEvents.find((e) => e.slug === trimmed);
    if (slugMatch) {
      return {
        event: slugMatch,
        requestedDateId: null,
        ambiguous: false,
        candidates: [slugMatch],
      };
    }

    if (!/^\d+$/.test(trimmed)) {
      return null;
    }

    const numericId = Number(trimmed);
    const dateMatches = allEvents.filter((e) => e.dates?.some((d) => d.id === numericId));
    const parentMatches = allEvents.filter((e) => e.id === numericId);

    const uniqueById = new Map<number, TesseraEvent>();
    for (const candidate of [...dateMatches, ...parentMatches]) {
      uniqueById.set(candidate.id, candidate);
    }
    const candidates = Array.from(uniqueById.values());

    if (candidates.length === 0) {
      return null;
    }

    const primary = dateMatches[0] ?? parentMatches[0];
    return {
      event: primary,
      requestedDateId: dateMatches.length > 0 ? numericId : null,
      ambiguous: candidates.length > 1,
      candidates,
    };
  } catch (error) {
    console.error('Error resolving Tessera event from path segment:', error);
    return null;
  }
}

/**
 * Resolve an event from a URL segment: exact slug match, or unambiguous numeric id.
 */
export async function resolveTesseraEventFromPathSegment(
  segment: string,
): Promise<TesseraEvent | null> {
  const resolved = await resolveTesseraEventTargetFromPathSegment(segment);
  if (!resolved || resolved.ambiguous) {
    return null;
  }
  return resolved.event;
}
