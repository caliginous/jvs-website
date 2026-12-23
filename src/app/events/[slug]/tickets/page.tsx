import { redirect } from 'next/navigation';
import {
  getTesseraEventPageHref,
  resolveTesseraDisplayState,
  resolveTesseraEventTargetFromPathSegment,
} from '@/lib/tessera-api';

interface TicketPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ date?: string | string[]; kind?: string | string[] }>;
}

export default async function TicketPage({ params, searchParams }: TicketPageProps) {
  const { slug } = await params;
  const query = searchParams ? await searchParams : {};
  const resolved = await resolveTesseraEventTargetFromPathSegment(slug, {
    date: query.date ?? null,
    kind: query.kind ?? null,
  });

  if (!resolved) {
    redirect('/events');
  }

  if (resolved.ambiguous) {
    redirect(`/events/${encodeURIComponent(slug)}`);
  }

  const { event, requestedDateId, hasSlugCollision } = resolved;
  const kindOpt = hasSlugCollision ? ('event' as const) : undefined;
  const displayState = resolveTesseraDisplayState(event, {
    requestedDateId,
    hasSlugCollision,
  });

  if (requestedDateId != null) {
    if (!displayState.isBookable) {
      redirect(getTesseraEventPageHref(event, { dateId: requestedDateId, kind: kindOpt }));
    }
    if (displayState.requestedOtherDate) {
      redirect(displayState.bookingTarget.href);
    }
  }

  if (event.isSoldOut || !event.hasAvailableTickets) {
    redirect(getTesseraEventPageHref(event, { dateId: requestedDateId, kind: kindOpt }));
  }

  redirect(displayState.bookingTarget.href);
}
