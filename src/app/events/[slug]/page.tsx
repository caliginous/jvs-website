import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import Link from 'next/link';
import { shouldBlockIndexing } from '@/lib/envPolicy';
import {
  fetchTesseraEvents,
  getTesseraBookingTarget,
  getTesseraShareUrl,
  isOccurrenceBookable,
  isValidOccurrenceDate,
  resolveTesseraDisplayState,
  resolveTesseraEventTargetFromPathSegment,
} from '@/lib/tessera-api';
import { sanitizeHtml } from '@/lib/sanitizeHtml';

// Revalidate individual event pages every hour
export const revalidate = 3600;

/** Strip tags for meta description (Tessera stores HTML in `description`). */
function plainTextFromHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

// Helper function to format date (using London timezone for consistency)
function formatDate(dateString: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) {
    return 'Date TBC';
  }

  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/London',
  }).format(date);
}

interface EventPageProps {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ date?: string | string[]; kind?: string | string[]; [key: string]: string | string[] | undefined }>;
}

// Generate metadata for social sharing (Open Graph / Twitter Cards)
export async function generateMetadata({ params, searchParams }: EventPageProps): Promise<Metadata> {
  const { slug } = await params;
  const query = searchParams ? await searchParams : {};
  const resolved = await resolveTesseraEventTargetFromPathSegment(slug, {
    date: query.date ?? null,
    kind: query.kind ?? null,
  });

  if (!resolved) {
    return {
      title: 'Event Not Found',
      description: 'The requested event could not be found.',
    };
  }
  if (resolved.ambiguous) {
    return {
      title: 'Choose an event',
      description: 'More than one event matched this link.',
    };
  }

  const { event, requestedDateId, explicitParentKind, hasSlugCollision } = resolved;
  const displayState = resolveTesseraDisplayState(event, {
    requestedDateId,
    hasSlugCollision,
  });
  const selectedDate = displayState.confirmedDate;
  const formattedSelectedDate = selectedDate ? formatDate(selectedDate) : null;
  const title = formattedSelectedDate ? `${event.title} - ${formattedSelectedDate}` : event.title;
  const baseDescription = event.description
    ? plainTextFromHtml(event.description)
    : `Join us for ${event.title} - a JVS event`;
  const description = formattedSelectedDate
    ? `${formattedSelectedDate} — ${baseDescription}`
    : baseDescription;
  const blockIndexing = shouldBlockIndexing();
  const siteOrigin = blockIndexing ? '' : (process.env.NEXT_PUBLIC_SITE_URL || 'https://jvs.org.uk');
  const url = siteOrigin
    ? getTesseraShareUrl(siteOrigin, slug, {
        dateId: requestedDateId,
        explicitParentKind,
      })
    : undefined;

  const ogImage =
    event.coverImage || (siteOrigin ? `${siteOrigin}/images/jvs-og-default.jpg` : undefined);

  return {
    title,
    description,
    ...(blockIndexing ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title,
      description,
      ...(url ? { url } : {}),
      type: 'website',
      siteName: 'Jewish Vegan Society',
      images: ogImage
        ? [
            {
              url: ogImage,
              width: 1200,
              height: 630,
              alt: title,
            },
          ]
        : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: ogImage ? [ogImage] : undefined,
    },
    ...(!blockIndexing && url ? { alternates: { canonical: url } } : {}),
  };
}

// Generate static params for all event date IDs
export async function generateStaticParams() {
  try {
    const events = await fetchTesseraEvents();
    const params: { slug: string }[] = [];

    events.forEach((event) => {
      params.push({ slug: event.id.toString() });
      if (event.slug) {
        params.push({ slug: event.slug });
      }
      if (event.dates) {
        event.dates.forEach((date) => {
          params.push({ slug: date.id.toString() });
        });
      }
    });

    return params;
  } catch (error) {
    console.error('Error generating static params:', error);
    return [];
  }
}

export default async function EventPage({ params, searchParams }: EventPageProps) {
  const { slug } = await params;
  const query = searchParams ? await searchParams : {};

  const resolved = await resolveTesseraEventTargetFromPathSegment(slug, {
    date: query.date ?? null,
    kind: query.kind ?? null,
  });

  if (!resolved) {
    notFound();
  }

  if (resolved.ambiguous) {
    return (
      <div className="min-h-screen bg-gray-50">
        <Navbar />
        <main className="max-w-3xl mx-auto px-4 py-16">
          <h1 className="text-3xl font-bold text-gray-900 mb-4">Choose an event</h1>
          <p className="text-gray-600 mb-8">
            More than one event matched this link. Please select the event you were looking for:
          </p>
          <div className="space-y-4">
            {resolved.candidateMatches.map((candidate) => {
              const matchedDate =
                candidate.matchedDateId != null
                  ? candidate.event.dates?.find((d) => d.id === candidate.matchedDateId)?.date
                  : candidate.event.nextDate;
              return (
                <Link
                  key={`${candidate.matchKind}-${candidate.event.id}-${candidate.matchedDateId ?? 'parent'}`}
                  href={candidate.href}
                  className="block rounded-lg border border-gray-200 bg-white p-5 hover:border-green-600"
                >
                  <span className="block text-lg font-semibold text-gray-900">
                    {candidate.event.title}
                  </span>
                  {isValidOccurrenceDate(matchedDate) && (
                    <span className="mt-1 block text-sm text-gray-600">
                      {formatDate(matchedDate)}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const { event, requestedDateId, hasSlugCollision } = resolved;
  const nowMs = Date.now();
  const {
    confirmedDate: eventDate,
    isUpcoming: isEventUpcoming,
    isPastOccurrence,
    requestedOtherDate,
    bookingTarget,
    needsOccurrenceChooser,
    hasNoBookableDates,
    safeEventUrl,
    canJoinWaitlist,
  } = resolveTesseraDisplayState(event, {
    requestedDateId,
    nowMs,
    hasSlugCollision,
  });
  const selectedSummaryUnavailable =
    !requestedOtherDate && (event.isSoldOut || !event.hasAvailableTickets);

  // Parse ticket types for display (nextDate summary only — never applied to a different occurrence)
  const ticketTypes = requestedOtherDate ? [] : event.categories || [];

  const getPriceDisplay = () => {
    if (requestedOtherDate) return null;
    if (ticketTypes.length === 0) {
      return event.minPrice ? `£${event.minPrice}` : 'Free';
    }
    if (ticketTypes.length === 1) {
      return `£${ticketTypes[0].price}`;
    }
    const prices = ticketTypes.map((t) => t.price).sort((a, b) => a - b);
    const minPrice = prices[0];
    const maxPrice = prices[prices.length - 1];
    return minPrice === maxPrice ? `£${minPrice}` : `£${minPrice} - £${maxPrice}`;
  };

  const displayVenue = event.venue?.name;
  const displayPrice = getPriceDisplay();

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />

      {/* Hero Section */}
      <section className="text-white" style={{ backgroundColor: '#1f4d1a' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="text-center">
            <h1 className="text-4xl md:text-5xl font-bold mb-4 text-white drop-shadow-lg" style={{ color: 'white' }}>
              {event.title}
            </h1>
            {eventDate && (
              <p className="text-xl mb-4 text-white font-medium drop-shadow" style={{ color: 'white' }}>
                {formatDate(eventDate)}
              </p>
            )}
            {isEventUpcoming && (
              <span className="bg-green-100 text-green-800 px-4 py-2 rounded-full text-sm font-medium shadow-sm">
                Upcoming Event
              </span>
            )}
            {isPastOccurrence && (
              <span className="bg-gray-200 text-gray-800 px-4 py-2 rounded-full text-sm font-medium shadow-sm">
                This occurrence has passed
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Featured Image Section */}
      {event.coverImage && (
        <section className="py-8 bg-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="relative">
              <img
                src={event.coverImage}
                alt={event.title}
                className="w-full h-64 md:h-80 lg:h-96 object-cover rounded-lg shadow-lg"
                style={{ maxHeight: '400px' }}
              />
            </div>
          </div>
        </section>
      )}

      {/* Event Content */}
      <section className="py-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-white rounded-lg shadow-lg overflow-hidden">
            <div className="p-8">
              {/* Event Details */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-8">
                {displayVenue && (
                  <div className="flex items-start">
                    <svg className="w-6 h-6 text-primary-600 mt-1 mr-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2">Venue</h3>
                      <p className="text-gray-600 text-lg">{displayVenue}</p>
                    </div>
                  </div>
                )}

                {eventDate && (
                  <div className="flex items-start">
                    <svg className="w-6 h-6 text-primary-600 mt-1 mr-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2">Date &amp; Time</h3>
                      <p className="text-gray-600 text-lg">{formatDate(eventDate)}</p>
                    </div>
                  </div>
                )}

                {/* Ticket price breakdown only for the unique nextDate summary */}
                {isEventUpcoming && ticketTypes.length > 0 && (
                  <div className="bg-white p-6 rounded-lg shadow-sm">
                    <h3 className="font-semibold text-gray-900 mb-3 text-lg">Tickets</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {ticketTypes.map((ticketType, index) => (
                        <div key={index} className="bg-white p-4 rounded-lg border border-gray-200 shadow-sm">
                          <div className="text-center">
                            <h4 className="font-semibold text-gray-900 mb-2">{ticketType.name}</h4>
                            <p className="text-2xl font-bold text-primary-600">£{ticketType.price}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Event Description */}
              {event.description && (
                <div className="mb-8 p-6 bg-gray-50 rounded-lg">
                  <div className="flex items-start">
                    <svg className="w-6 h-6 text-primary-600 mt-1 mr-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <div className="flex-1">
                      <h3 className="font-semibold text-gray-900 mb-3 text-lg">About This Event</h3>
                      <div className="prose prose-lg max-w-none text-gray-600 prose-headings:text-gray-900">
                        <div
                          className="content-links leading-relaxed [&_a]:text-sky-600 [&_a]:underline [&_a:hover]:text-primary-600"
                          dangerouslySetInnerHTML={{ __html: sanitizeHtml(event.description) }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Price Section - Full Width */}
              {displayPrice && !isPastOccurrence && (
                <div className="mb-8 p-6 bg-gray-50 rounded-lg">
                  <div className="flex items-start">
                    <svg className="w-6 h-6 text-primary-600 mt-1 mr-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1" />
                    </svg>
                    <div>
                      <h3 className="font-semibold text-gray-900 mb-2 text-lg">Price</h3>
                      <p className="text-2xl font-bold text-primary-600">{displayPrice}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* On-site occurrence chooser when nextDate cannot be mapped uniquely */}
              {needsOccurrenceChooser && (
                <div className="mb-8 rounded-lg border border-gray-200 bg-gray-50 p-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-3">Select a date</h3>
                  <p className="text-gray-600 mb-4">
                    Choose the exact upcoming session you wish to book on Tessera:
                  </p>
                  <div className="space-y-3">
                    {(event.dates ?? []).map((occurrence) => {
                      const label = occurrence.title || `Session ${occurrence.id}`;
                      const validDate = isValidOccurrenceDate(occurrence.date);
                      const occurrenceBookable = isOccurrenceBookable(occurrence, nowMs);
                      const occTarget = getTesseraBookingTarget(event, occurrence.id, nowMs, {
                        hasSlugCollision,
                      });
                      const canLinkOccurrence =
                        occurrenceBookable &&
                        (occTarget.kind === 'event-url' || occTarget.kind === 'booking');
                      if (!canLinkOccurrence) {
                        return (
                          <div
                            key={occurrence.id}
                            className="block rounded-lg border border-gray-200 bg-gray-100 p-4 text-gray-500"
                          >
                            <span className="block font-semibold text-gray-700">{label}</span>
                            <span className="mt-1 block text-sm">
                              {!validDate
                                ? 'Date TBC (Not yet bookable)'
                                : !occurrenceBookable
                                  ? `${formatDate(occurrence.date as string)} (Unavailable / passed)`
                                  : `${formatDate(occurrence.date as string)} (Unavailable right now)`}
                            </span>
                          </div>
                        );
                      }
                      return (
                        <a
                          key={occurrence.id}
                          href={occTarget.href}
                          className="block rounded-lg border border-gray-200 bg-white p-4 hover:border-green-600"
                        >
                          <span className="block font-semibold text-gray-900">{label}</span>
                          <span className="mt-1 block text-sm text-gray-600">
                            {formatDate(occurrence.date as string)}
                          </span>
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {(hasNoBookableDates || (requestedOtherDate && bookingTarget.kind === 'non-bookable')) &&
                !isPastOccurrence && (
                <div className="mb-8 rounded-lg border border-gray-200 bg-gray-50 p-6">
                  <p className="font-medium text-gray-800">
                    There are no upcoming bookable dates for this event right now.
                  </p>
                </div>
              )}

              {selectedSummaryUnavailable &&
                !canJoinWaitlist &&
                !isPastOccurrence &&
                !needsOccurrenceChooser &&
                !hasNoBookableDates && (
                <div className="mb-8 rounded-lg border border-gray-200 bg-gray-50 p-6">
                  <p className="font-medium text-gray-800">
                    {event.isSoldOut
                      ? 'This session is currently sold out.'
                      : 'Tickets are not currently available for this session.'}
                  </p>
                </div>
              )}

              {/* Action Buttons */}
              <div className="mt-8 pt-8 border-t border-gray-200">
                <div className="flex flex-col sm:flex-row gap-4">
                  <Link
                    href="/events"
                    className="inline-flex items-center justify-center px-8 py-4 border-2 border-primary-600 text-primary-600 hover:bg-primary-600 hover:text-white rounded-lg font-semibold transition-colors duration-200"
                  >
                    <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                    </svg>
                    Back to Events
                  </Link>

                  {isPastOccurrence ? null : requestedOtherDate &&
                    (bookingTarget.kind === 'booking' || bookingTarget.kind === 'event-url') ? (
                    <a
                      href={bookingTarget.href}
                      className="inline-flex items-center justify-center px-8 py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-semibold transition-colors duration-200 shadow-lg hover:shadow-xl"
                      style={{ backgroundColor: '#1f4d1a', color: 'white' }}
                    >
                      Check availability &amp; book
                    </a>
                  ) : needsOccurrenceChooser ? null : canJoinWaitlist && safeEventUrl ? (
                    <a
                      href={safeEventUrl}
                      className="inline-flex items-center justify-center px-8 py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-semibold transition-colors duration-200 shadow-lg hover:shadow-xl"
                      style={{ backgroundColor: '#1f4d1a', color: 'white' }}
                    >
                      Join waitlist
                    </a>
                  ) : !selectedSummaryUnavailable &&
                    (bookingTarget.kind === 'event-url' || bookingTarget.kind === 'booking') ? (
                    <a
                      href={bookingTarget.href}
                      className="inline-flex items-center justify-center px-8 py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-semibold transition-colors duration-200 shadow-lg hover:shadow-xl"
                      style={{ backgroundColor: '#1f4d1a', color: 'white' }}
                    >
                      Purchase Tickets
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
