import { redirect } from 'next/navigation';
import { resolveTesseraEventFromPathSegment } from '@/lib/tessera-api';

interface TicketPageProps {
  params: Promise<{ slug: string }>;
}

export default async function TicketPage({ params }: TicketPageProps) {
  const { slug } = await params;
  const event = await resolveTesseraEventFromPathSegment(slug);

  if (!event) {
    // If event not found, redirect to events page
    redirect('/events');
  }

  // Redirect to the tickets.jvs.org.uk subdomain for ticket purchase. Tessera's
  // booking route is keyed by eventDateId (not the parent event id), so always use
  // the first date id when available — matching the event-card CTA in
  // `src/components/TesseraEventCard.tsx`.
  const dateId = event.dates?.[0]?.id ?? event.id;
  redirect(`https://tickets.jvs.org.uk/booking/${dateId}`);
} 