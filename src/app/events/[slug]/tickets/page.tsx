import { redirect } from 'next/navigation';
import {
  getTesseraBookingTarget,
  getTesseraEventPageHref,
  isOccurrenceBookable,
  isRequestedDateDifferentFromNext,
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

  const { event, requestedDateId } = resolved;

  if (requestedDateId != null) {
    const requestedOccurrence = event.dates?.find((d) => d.id === requestedDateId);
    if (!isOccurrenceBookable(requestedOccurrence)) {
      redirect(getTesseraEventPageHref(event, { dateId: requestedDateId }));
    }
    if (isRequestedDateDifferentFromNext(event, requestedDateId)) {
      const target = getTesseraBookingTarget(event, requestedDateId);
      redirect(target.href);
    }
  }

  if (event.isSoldOut || !event.hasAvailableTickets) {
    redirect(getTesseraEventPageHref(event));
  }

  const target = getTesseraBookingTarget(event, requestedDateId);
  redirect(target.href);
}
