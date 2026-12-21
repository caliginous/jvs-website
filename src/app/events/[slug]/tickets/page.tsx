import { redirect } from 'next/navigation';
import {
  getTesseraBookingTarget,
  isRequestedDateDifferentFromNext,
  resolveTesseraEventTargetFromPathSegment,
  TESSERA_PUBLIC_ORIGIN,
} from '@/lib/tessera-api';

interface TicketPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ date?: string; kind?: string }>;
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

  // When an explicit occurrence differs from the feed's unique nextDate summary,
  // send the buyer directly to that occurrence on Tessera so Tessera displays
  // its live availability and waitlist status.
  if (
    requestedDateId != null &&
    isRequestedDateDifferentFromNext(event, requestedDateId)
  ) {
    redirect(`${TESSERA_PUBLIC_ORIGIN}/booking/${requestedDateId}`);
  }

  if (event.isSoldOut || !event.hasAvailableTickets) {
    const safeSegment = encodeURIComponent(event.slug ?? String(event.id));
    redirect(`/events/${safeSegment}`);
  }

  const target = getTesseraBookingTarget(event, requestedDateId);
  redirect(target.href);
}
