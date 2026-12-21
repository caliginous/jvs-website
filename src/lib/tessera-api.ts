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

export interface TesseraEventCandidate {
  event: TesseraEvent;
  matchKind: 'slug' | 'date' | 'event';
  matchedDateId: number | null;
  href: string;
}

export interface ResolvedTesseraEvent {
  event: TesseraEvent;
  requestedDateId: number | null;
  ambiguous: boolean;
  candidates: TesseraEvent[];
  candidateMatches: TesseraEventCandidate[];
}

export type TesseraBookingTarget =
  | { kind: 'booking'; dateId: number; href: string }
  | { kind: 'chooser'; href: string };

/** Build an unambiguous internal event URL that preserves occurrence or parent identity. */
export function getTesseraEventPageHref(
  event: TesseraEvent,
  options?: { dateId?: number | null; kind?: 'event' },
): string {
  const safeSegment = encodeURIComponent(event.slug ?? String(event.id));
  if (options?.dateId != null) {
    return `/events/${safeSegment}?date=${encodeURIComponent(String(options.dateId))}`;
  }
  if (!event.slug || options?.kind === 'event') {
    return `/events/${safeSegment}?kind=event`;
  }
  return `/events/${safeSegment}`;
}

/**
 * Return the single occurrence matching `event.nextDate`, or null when missing,
 * invalid, or ambiguous (multiple occurrences sharing the same timestamp).
 */
export function findUniqueNextDateEntry(event: TesseraEvent) {
  if (!event.nextDate || !event.dates?.length) return null;
  const targetMs = Date.parse(event.nextDate);
  if (Number.isNaN(targetMs)) return null;
  const matches = event.dates.filter(
    (d) => d.date != null && !Number.isNaN(Date.parse(d.date)) && Date.parse(d.date) === targetMs,
  );
  return matches.length === 1 ? matches[0] : null;
}

/** True when `event.nextDate` matches more than one occurrence timestamp. */
export function hasAmbiguousNextDate(event: TesseraEvent): boolean {
  if (!event.nextDate || !event.dates?.length) return false;
  const targetMs = Date.parse(event.nextDate);
  if (Number.isNaN(targetMs)) return false;
  const matches = event.dates.filter(
    (d) => d.date != null && !Number.isNaN(Date.parse(d.date)) && Date.parse(d.date) === targetMs,
  );
  return matches.length > 1;
}

/** True when an explicit occurrence id refers to a date other than the feed's unique nextDate summary. */
export function isRequestedDateDifferentFromNext(
  event: TesseraEvent,
  requestedDateId: number | null,
): boolean {
  if (requestedDateId == null) return false;
  const nextEntry = findUniqueNextDateEntry(event);
  return nextEntry ? nextEntry.id !== requestedDateId : true;
}

/**
 * Compute a safe booking destination for an event. Never substitutes the parent
 * event id as a booking date id, never guesses among duplicate timestamps, and
 * never treats an inconsistent single date without a matching nextDate as
 * confirmed. Falls back to the on-site event chooser page when ambiguous.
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

  const nextEntry = findUniqueNextDateEntry(event);
  if (nextEntry) {
    return {
      kind: 'booking',
      dateId: nextEntry.id,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${nextEntry.id}`,
    };
  }

  return {
    kind: 'chooser',
    href: getTesseraEventPageHref(event),
  };
}

/**
 * Resolve an event (and any explicitly requested occurrence id) from a URL
 * segment plus optional query disambiguators (`date`, `kind`). Exact full slugs
 * are always matched before purely numeric IDs, and collisions between a parent
 * event ID and another event's date ID are flagged as ambiguous with
 * non-looping candidate hrefs that preserve the exact matched occurrence.
 */
export async function resolveTesseraEventTargetFromPathSegment(
  segment: string,
  options?: { date?: string | null; kind?: string | null },
): Promise<ResolvedTesseraEvent | null> {
  const trimmed = segment.trim();
  if (!trimmed) {
    return null;
  }

  const rawDate = options?.date?.trim() || null;
  const explicitDateId = rawDate && /^\d+$/.test(rawDate) ? Number(rawDate) : null;
  const explicitParentKind = options?.kind === 'event';

  try {
    const allEvents = await fetchTesseraEvents();

    // 1. Exact full slug match always wins over numeric parsing.
    const slugMatch = allEvents.find((e) => e.slug === trimmed);
    if (slugMatch) {
      if (explicitDateId != null && !slugMatch.dates?.some((d) => d.id === explicitDateId)) {
        return null;
      }
      return {
        event: slugMatch,
        requestedDateId: explicitDateId,
        ambiguous: false,
        candidates: [slugMatch],
        candidateMatches: [
          {
            event: slugMatch,
            matchKind: explicitDateId != null ? 'date' : 'slug',
            matchedDateId: explicitDateId,
            href: getTesseraEventPageHref(slugMatch, { dateId: explicitDateId }),
          },
        ],
      };
    }

    // 2. Otherwise only strict unsigned integers may match numeric IDs.
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }

    const numericId = Number(trimmed);
    const dateMatches = allEvents.filter((e) => e.dates?.some((d) => d.id === numericId));
    const parentMatches = allEvents.filter((e) => e.id === numericId);

    // Disambiguated follow-up: user explicitly selected parent event (`?kind=event`).
    if (explicitParentKind && parentMatches.length === 1) {
      const targetEvent = parentMatches[0];
      if (explicitDateId != null && !targetEvent.dates?.some((d) => d.id === explicitDateId)) {
        return null;
      }
      return {
        event: targetEvent,
        requestedDateId: explicitDateId,
        ambiguous: false,
        candidates: [targetEvent],
        candidateMatches: [
          {
            event: targetEvent,
            matchKind: explicitDateId != null ? 'date' : 'event',
            matchedDateId: explicitDateId,
            href: getTesseraEventPageHref(targetEvent, { dateId: explicitDateId, kind: 'event' }),
          },
        ],
      };
    }

    // Disambiguated follow-up: user explicitly selected occurrence (`?date=<id>`).
    if (explicitDateId != null) {
      const byExplicitDate = allEvents.filter((e) =>
        e.dates?.some((d) => d.id === explicitDateId),
      );
      if (byExplicitDate.length === 1) {
        const targetEvent = byExplicitDate[0];
        return {
          event: targetEvent,
          requestedDateId: explicitDateId,
          ambiguous: false,
          candidates: [targetEvent],
          candidateMatches: [
            {
              event: targetEvent,
              matchKind: 'date',
              matchedDateId: explicitDateId,
              href: getTesseraEventPageHref(targetEvent, { dateId: explicitDateId }),
            },
          ],
        };
      }
    }

    const candidateMatches: TesseraEventCandidate[] = [];
    const seenKeys = new Set<string>();

    for (const ev of dateMatches) {
      const key = `date:${ev.id}:${numericId}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateMatches.push({
          event: ev,
          matchKind: 'date',
          matchedDateId: numericId,
          href: getTesseraEventPageHref(ev, { dateId: numericId }),
        });
      }
    }

    for (const ev of parentMatches) {
      const key = `event:${ev.id}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateMatches.push({
          event: ev,
          matchKind: 'event',
          matchedDateId: null,
          href: getTesseraEventPageHref(ev, { kind: 'event' }),
        });
      }
    }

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
      candidateMatches,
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
