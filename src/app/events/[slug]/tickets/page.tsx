import { redirect } from 'next/navigation';
import {
  getTesseraBookingTarget,
  isRequestedDateDifferentFromNext,
  resolveTesseraEventTargetFromPathSegment,
  TESSERA_PUBLIC_ORIGIN,
} from '@/lib/tessera-api';

interface TicketPageProps {
  params: Promise<{ slug: string }>;
}

export default async function TicketPage({ params }: TicketPageProps) {
  const { slug } = await params;
  const resolved = await resolveTesseraEventTargetFromPathSegment(slug);

  if (!resolved || resolved.ambiguous) {
    redirect('/events');
  }

  const { event, requestedDateId } = resolved;

  // When an explicit occurrence differs from the feed's nextDate summary, send
  // the buyer directly to that occurrence on Tessera so Tessera displays its
  // live availability and waitlist status.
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