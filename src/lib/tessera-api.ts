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
  hasSlugCollision: boolean;
  candidates: TesseraEvent[];
  candidateMatches: TesseraEventCandidate[];
}

export type TesseraBookingTarget =
  | { kind: 'event-url'; dateId: number; href: string }
  | { kind: 'booking'; dateId: number; href: string }
  | { kind: 'chooser'; href: string }
  | { kind: 'non-bookable'; href: string };

export type TesseraOccurrence = NonNullable<TesseraEvent['dates']>[number];

export interface TesseraDisplayState {
  selectedOccurrence: TesseraOccurrence | null;
  confirmedDate: string | null;
  cardDisplayDate: string | null;
  isBookable: boolean;
  isUpcoming: boolean;
  isPastOccurrence: boolean;
  requestedOtherDate: boolean;
  bookingTarget: TesseraBookingTarget;
  bookableOccurrences: TesseraOccurrence[];
  needsOccurrenceChooser: boolean;
  hasNoBookableDates: boolean;
  safeEventUrl: string | null;
  canJoinWaitlist: boolean;
}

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

/** True when a slugless event's numeric ID collides with another event's numeric slug. */
export function hasNumericSlugCollision(
  event: TesseraEvent,
  allEvents: TesseraEvent[],
): boolean {
  if (event.slug) return false;
  const idStr = String(event.id);
  return allEvents.some((other) => other.id !== event.id && other.slug === idStr);
}

/**
 * Compute the set of slugless event IDs whose numeric ID collides with another
 * event's numeric slug. Run against the complete feed BEFORE filtering, sorting,
 * or slicing (e.g. homepage 3-event limit).
 */
export function computeNumericSlugCollisionIds(events: TesseraEvent[]): Set<number> {
  const ownersByNumericSlug = new Map<string, number[]>();
  for (const ev of events) {
    if (ev.slug && /^\d+$/.test(ev.slug)) {
      const owners = ownersByNumericSlug.get(ev.slug) ?? [];
      owners.push(ev.id);
      ownersByNumericSlug.set(ev.slug, owners);
    }
  }
  const collidingIds = new Set<number>();
  for (const ev of events) {
    if (ev.slug) continue;
    const owners = ownersByNumericSlug.get(String(ev.id));
    if (owners && owners.some((ownerId) => ownerId !== ev.id)) {
      collidingIds.add(ev.id);
    }
  }
  return collidingIds;
}

/**
 * Return a verified Tessera event page URL (preserving valid attribution query
 * params from `event.url`), or `null` when a slugless event collides with
 * another event's numeric slug and `event.url` does not use `/e/<id>`.
 */
export function getSafeTesseraEventUrl(
  event: TesseraEvent,
  options?: { hasSlugCollision?: boolean },
): string | null {
  const hasSlugCollision = options?.hasSlugCollision ?? false;
  const idSeg = encodeURIComponent(String(event.id));
  const slugSeg = event.slug ? encodeURIComponent(event.slug) : null;

  if (event.url && typeof event.url === 'string') {
    try {
      const parsed = new URL(event.url);
      if (parsed.origin === TESSERA_PUBLIC_ORIGIN) {
        const isExplicitParentRoute = parsed.pathname === `/e/${idSeg}`;
        const isExpectedSlugRoute = slugSeg
          ? parsed.pathname === `/events/${slugSeg}` || parsed.pathname === `/events/${event.slug}`
          : false;
        const isExpectedIdRoute = !slugSeg && parsed.pathname === `/events/${idSeg}`;

        if (isExplicitParentRoute || isExpectedSlugRoute || (isExpectedIdRoute && !hasSlugCollision)) {
          return `${parsed.origin}${parsed.pathname}${parsed.search}`;
        }
      }
    } catch {
      // Ignore malformed event.url and fall back below.
    }
  }

  if (hasSlugCollision) {
    return null;
  }
  return `${TESSERA_PUBLIC_ORIGIN}/events/${slugSeg ?? idSeg}`;
}

/**
 * Build an unambiguous internal event URL that preserves occurrence or parent
 * identity. Explicit `kind: 'event'` always uses `event.id` (never `event.slug`)
 * so numeric slugs can never masquerade as another event's parent ID.
 */
export function getTesseraEventPageHref(
  event: TesseraEvent,
  options?: { dateId?: number | null; kind?: 'event' },
): string {
  const forceParentId = options?.kind === 'event' || !event.slug;
  const safeSegment = encodeURIComponent(forceParentId ? String(event.id) : (event.slug as string));
  const params = new URLSearchParams();
  if (forceParentId) {
    params.set('kind', 'event');
  }
  if (options?.dateId != null) {
    params.set('date', String(options.dateId));
  }
  const qs = params.toString();
  return qs ? `/events/${safeSegment}?${qs}` : `/events/${safeSegment}`;
}

/**
 * Build a shareable / canonical event URL that preserves selected occurrence
 * and parent disambiguation while excluding tracking and unrelated query params.
 */
export function getTesseraShareUrl(
  siteOrigin: string,
  slug: string,
  options?: { dateId?: number | null; explicitParentKind?: boolean },
): string {
  const base = `${siteOrigin.replace(/\/$/, '')}/events/${encodeURIComponent(slug)}`;
  const params = new URLSearchParams();
  if (options?.explicitParentKind) {
    params.set('kind', 'event');
  }
  if (options?.dateId != null) {
    params.set('date', String(options.dateId));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Return the single occurrence matching `event.nextDate`, or null when missing,
 * invalid, unmatched, or ambiguous (multiple occurrences sharing the timestamp).
 */
export function findUniqueNextDateEntry(event: TesseraEvent): TesseraOccurrence | null {
  if (!isValidOccurrenceDate(event.nextDate) || !event.dates?.length) return null;
  const targetMs = Date.parse(event.nextDate);
  const matches = event.dates.filter(
    (d) => isValidOccurrenceDate(d.date) && Date.parse(d.date) === targetMs,
  );
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Return the single earliest upcoming valid occurrence, or null when there are
 * none or when multiple occurrences share the earliest upcoming timestamp.
 */
export function findUniqueEarliestUpcomingOccurrence(
  event: TesseraEvent,
  nowMs: number = Date.now(),
): TesseraOccurrence | null {
  const upcoming = (event.dates ?? []).filter((d) => isOccurrenceBookable(d, nowMs));
  if (upcoming.length === 0) return null;
  let minMs = Infinity;
  for (const occ of upcoming) {
    const ms = Date.parse(occ.date as string);
    if (ms < minMs) minMs = ms;
  }
  const earliest = upcoming.filter((d) => Date.parse(d.date as string) === minMs);
  return earliest.length === 1 ? earliest[0] : null;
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
 * Compute a safe booking destination for an event.
 * - Preserves the full-featured Tessera event page URL whenever the target
 *   occurrence is the unique earliest upcoming occurrence (so free registration,
 *   donations, live availability, waitlists, claims, and attribution work).
 * - Never lets `event.url` bypass occurrence disambiguation or eligibility.
 * - Routes explicit non-earliest future occurrences to `/booking/<dateId>`
 *   (documented as dependent on Tessera T1 remediation for full parity).
 * - Never offers booking links for past, missing, invalid, or colliding dates.
 */
export function getTesseraBookingTarget(
  event: TesseraEvent,
  requestedDateId?: number | null,
  nowMs: number = Date.now(),
  options?: { hasSlugCollision?: boolean },
): TesseraBookingTarget {
  const earliestUpcoming = findUniqueEarliestUpcomingOccurrence(event, nowMs);
  const safeEventUrl = getSafeTesseraEventUrl(event, options);
  const kindOpt = options?.hasSlugCollision ? ('event' as const) : undefined;

  if (requestedDateId != null) {
    const requestedOccurrence = event.dates?.find((d) => d.id === requestedDateId);
    if (!isOccurrenceBookable(requestedOccurrence, nowMs)) {
      return {
        kind: 'non-bookable',
        href: getTesseraEventPageHref(event, { dateId: requestedDateId, kind: kindOpt }),
      };
    }
    if (earliestUpcoming && earliestUpcoming.id === requestedDateId) {
      if (safeEventUrl) {
        return {
          kind: 'event-url',
          dateId: requestedDateId,
          href: safeEventUrl,
        };
      }
      return {
        kind: 'non-bookable',
        href: getTesseraEventPageHref(event, { dateId: requestedDateId, kind: 'event' }),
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
    if (earliestUpcoming && earliestUpcoming.id === nextEntry.id) {
      if (safeEventUrl) {
        return {
          kind: 'event-url',
          dateId: nextEntry.id,
          href: safeEventUrl,
        };
      }
      return {
        kind: 'non-bookable',
        href: getTesseraEventPageHref(event, { kind: 'event' }),
      };
    }
    return {
      kind: 'chooser',
      href: getTesseraEventPageHref(event, { kind: kindOpt }),
    };
  }

  const hasAnyBookableDate = (event.dates ?? []).some((d) => isOccurrenceBookable(d, nowMs));
  if (hasAnyBookableDate) {
    return {
      kind: 'chooser',
      href: getTesseraEventPageHref(event, { kind: kindOpt }),
    };
  }

  return {
    kind: 'non-bookable',
    href: getTesseraEventPageHref(event, { kind: kindOpt }),
  };
}

/**
 * Centralised occurrence selection and display/waitlist eligibility state shared
 * across cards, event pages, metadata, and ticket redirects.
 */
export function resolveTesseraDisplayState(
  event: TesseraEvent,
  options?: { requestedDateId?: number | null; nowMs?: number; hasSlugCollision?: boolean },
): TesseraDisplayState {
  const nowMs = options?.nowMs ?? Date.now();
  const requestedDateId = options?.requestedDateId ?? null;
  const hasSlugCollision = options?.hasSlugCollision ?? false;
  const requestedOtherDate = isRequestedDateDifferentFromNext(event, requestedDateId);

  const selectedOccurrence =
    requestedDateId != null
      ? (event.dates?.find((d) => d.id === requestedDateId) ?? null)
      : findUniqueNextDateEntry(event);

  const confirmedDate =
    selectedOccurrence && isValidOccurrenceDate(selectedOccurrence.date)
      ? selectedOccurrence.date
      : null;

  let cardDisplayDate: string | null = confirmedDate;
  if (
    cardDisplayDate == null &&
    requestedDateId == null &&
    event.nextDate == null &&
    event.dates &&
    event.dates.length > 0
  ) {
    const validDates = event.dates.filter((d) => isValidOccurrenceDate(d.date));
    if (validDates.length > 0 && validDates.every((d) => !isOccurrenceBookable(d, nowMs))) {
      // Preserve historical date display for past-only events when nextDate is absent.
      cardDisplayDate = validDates[0].date as string;
    }
  }

  const isBookable = isOccurrenceBookable(selectedOccurrence, nowMs);
  const isUpcoming = confirmedDate != null && isBookable;
  const isPastOccurrence = confirmedDate != null && !isBookable;

  const bookingTarget = getTesseraBookingTarget(event, requestedDateId, nowMs, {
    hasSlugCollision,
  });
  const bookableOccurrences = (event.dates ?? []).filter((d) => isOccurrenceBookable(d, nowMs));
  const needsOccurrenceChooser =
    !requestedOtherDate && bookingTarget.kind === 'chooser' && bookableOccurrences.length > 0;
  const hasNoBookableDates = !requestedOtherDate && bookingTarget.kind === 'non-bookable';
  const safeEventUrl = getSafeTesseraEventUrl(event, { hasSlugCollision });
  const canJoinWaitlist = Boolean(
    event.isSoldOut &&
      !requestedOtherDate &&
      !needsOccurrenceChooser &&
      isBookable &&
      bookingTarget.kind === 'event-url' &&
      safeEventUrl,
  );

  return {
    selectedOccurrence,
    confirmedDate,
    cardDisplayDate,
    isBookable,
    isUpcoming,
    isPastOccurrence,
    requestedOtherDate,
    bookingTarget,
    bookableOccurrences,
    needsOccurrenceChooser,
    hasNoBookableDates,
    safeEventUrl,
    canJoinWaitlist,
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
        hasSlugCollision: hasNumericSlugCollision(targetEvent, allEvents),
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
        hasSlugCollision: hasNumericSlugCollision(slugMatch, allEvents),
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
        hasSlugCollision: hasNumericSlugCollision(targetEvent, allEvents),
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
      hasSlugCollision: hasNumericSlugCollision(primary, allEvents),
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
