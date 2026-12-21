import type { TesseraEvent } from './types';

export const TESSERA_PUBLIC_ORIGIN = 'https://tickets.jvs.org.uk';

const TESSERA_API_BASE = `${TESSERA_PUBLIC_ORIGIN}/api`;

/** Bust this tag from `/api/revalidate-events` so marketing pages refetch Tessera JSON (cover images, etc.). */
export const TESSERA_EVENTS_CACHE_TAG = 'tessera-events';

const FETCH_TIMEOUT_MS = 6000;
const FETCH_RETRIES = 1;

export type QueryParamValue = string | string[] | null | undefined;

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
  explicitParentKind: boolean;
  ambiguous: boolean;
  candidates: TesseraEvent[];
  candidateMatches: TesseraEventCandidate[];
}

export type TesseraBookingTarget =
  | { kind: 'booking'; dateId: number; href: string }
  | { kind: 'chooser'; href: string }
  | { kind: 'non-bookable'; href: string };

export type TesseraOccurrence = NonNullable<TesseraEvent['dates']>[number];

function parseDateParam(value: QueryParamValue): number | null | 'invalid' {
  if (Array.isArray(value)) return 'invalid';
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return 'invalid';
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  return Number(trimmed);
}

function parseKindParam(value: QueryParamValue): 'event' | null | 'invalid' {
  if (Array.isArray(value)) return 'invalid';
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return 'invalid';
  return trimmed === 'event' ? 'event' : 'invalid';
}

/** True when a date string parses to a valid timestamp. */
export function isValidOccurrenceDate(
  dateString: string | null | undefined,
): dateString is string {
  if (!dateString || typeof dateString !== 'string') return false;
  return !Number.isNaN(Date.parse(dateString));
}

/** Centralised occurrence eligibility check shared across cards, pages, choosers, and ticket routes. */
export function isOccurrenceBookable(
  occurrence: TesseraOccurrence | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!occurrence || !isValidOccurrenceDate(occurrence.date)) {
    return false;
  }
  return Date.parse(occurrence.date) > nowMs;
}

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
 * Build a shareable / canonical event URL that preserves selected occurrence or
 * parent disambiguation while excluding tracking and unrelated query parameters.
 */
export function getTesseraShareUrl(
  siteOrigin: string,
  slug: string,
  options?: { dateId?: number | null; explicitParentKind?: boolean },
): string {
  const base = `${siteOrigin.replace(/\/$/, '')}/events/${encodeURIComponent(slug)}`;
  const params = new URLSearchParams();
  if (options?.dateId != null) {
    params.set('date', String(options.dateId));
  } else if (options?.explicitParentKind) {
    params.set('kind', 'event');
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Return the single occurrence matching `event.nextDate`, or null when missing,
 * invalid, or ambiguous (multiple occurrences sharing the same timestamp).
 */
export function findUniqueNextDateEntry(event: TesseraEvent): TesseraOccurrence | null {
  if (!isValidOccurrenceDate(event.nextDate) || !event.dates?.length) return null;
  const targetMs = Date.parse(event.nextDate);
  const matches = event.dates.filter(
    (d) => isValidOccurrenceDate(d.date) && Date.parse(d.date) === targetMs,
  );
  return matches.length === 1 ? matches[0] : null;
}

/** True when `event.nextDate` matches more than one occurrence timestamp. */
export function hasAmbiguousNextDate(event: TesseraEvent): boolean {
  if (!isValidOccurrenceDate(event.nextDate) || !event.dates?.length) return false;
  const targetMs = Date.parse(event.nextDate);
  const matches = event.dates.filter(
    (d) => isValidOccurrenceDate(d.date) && Date.parse(d.date) === targetMs,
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
 * event id as a booking date id, never guesses among duplicate timestamps,
 * never treats an inconsistent single date without a matching nextDate as
 * confirmed, and never offers booking links for past, missing, or invalid dates.
 */
export function getTesseraBookingTarget(
  event: TesseraEvent,
  requestedDateId?: number | null,
  nowMs: number = Date.now(),
): TesseraBookingTarget {
  if (requestedDateId != null) {
    const requestedOccurrence = event.dates?.find((d) => d.id === requestedDateId);
    if (!isOccurrenceBookable(requestedOccurrence, nowMs)) {
      return {
        kind: 'non-bookable',
        href: getTesseraEventPageHref(event, { dateId: requestedDateId }),
      };
    }
    return {
      kind: 'booking',
      dateId: requestedDateId,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${requestedDateId}`,
    };
  }

  const nextEntry = findUniqueNextDateEntry(event);
  if (nextEntry && isOccurrenceBookable(nextEntry, nowMs)) {
    return {
      kind: 'booking',
      dateId: nextEntry.id,
      href: `${TESSERA_PUBLIC_ORIGIN}/booking/${nextEntry.id}`,
    };
  }

  const hasAnyBookableDate = (event.dates ?? []).some((d) => isOccurrenceBookable(d, nowMs));
  if (hasAnyBookableDate) {
    return {
      kind: 'chooser',
      href: getTesseraEventPageHref(event),
    };
  }

  return {
    kind: 'non-bookable',
    href: getTesseraEventPageHref(event),
  };
}

/**
 * Resolve an event (and any explicitly requested occurrence id) from a URL
 * segment plus optional query disambiguators (`date`, `kind`). Validates the
 * complete event/occurrence association, rejects malformed or repeated params,
 * honours explicit `kind=event` disambiguation even against numeric slugs,
 * and preserves exact slug precedence when `kind` is absent.
 */
export async function resolveTesseraEventTargetFromPathSegment(
  segment: string,
  options?: { date?: QueryParamValue; kind?: QueryParamValue },
): Promise<ResolvedTesseraEvent | null> {
  const trimmed = segment.trim();
  if (!trimmed) {
    return null;
  }

  const parsedDate = parseDateParam(options?.date);
  if (parsedDate === 'invalid') {
    return null;
  }

  const parsedKind = parseKindParam(options?.kind);
  if (parsedKind === 'invalid') {
    return null;
  }

  const explicitDateId = parsedDate;
  const explicitParentKind = parsedKind === 'event';

  try {
    const allEvents = await fetchTesseraEvents();

    // Explicit `kind=event` always targets parent ID when segment is numeric
    // (even if another event has a matching numeric slug).
    if (explicitParentKind && /^\d+$/.test(trimmed)) {
      const parentId = Number(trimmed);
      const targetEvent = allEvents.find((e) => e.id === parentId);
      if (!targetEvent) {
        return null;
      }
      if (explicitDateId != null && !targetEvent.dates?.some((d) => d.id === explicitDateId)) {
        return null;
      }
      return {
        event: targetEvent,
        requestedDateId: explicitDateId,
        explicitParentKind: true,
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

    // Ordinary exact full slug precedence when `kind=event` was not requested.
    const slugMatch = allEvents.find((e) => e.slug === trimmed);
    if (slugMatch) {
      if (explicitDateId != null && !slugMatch.dates?.some((d) => d.id === explicitDateId)) {
        return null;
      }
      return {
        event: slugMatch,
        requestedDateId: explicitDateId,
        explicitParentKind: false,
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

    // Reject non-numeric segments that did not match a full slug.
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }

    const numericId = Number(trimmed);
    const dateMatches = allEvents.filter((e) => e.dates?.some((d) => d.id === numericId));
    const parentMatches = allEvents.filter((e) => e.id === numericId);

    // If an explicit `?date=` was supplied with a numeric segment, require that
    // the event matched by this segment actually owns that exact date id.
    if (explicitDateId != null) {
      const associatedEvents = Array.from(
        new Map([...dateMatches, ...parentMatches].map((e) => [e.id, e])).values(),
      ).filter((e) => e.dates?.some((d) => d.id === explicitDateId));

      if (associatedEvents.length !== 1) {
        return null;
      }
      const targetEvent = associatedEvents[0];
      return {
        event: targetEvent,
        requestedDateId: explicitDateId,
        explicitParentKind: false,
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
      explicitParentKind: false,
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
