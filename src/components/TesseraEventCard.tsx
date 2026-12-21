'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import type { TesseraEvent } from '@/lib/types';
import {
  getTesseraEventPageHref,
  isValidOccurrenceDate,
  resolveTesseraDisplayState,
} from '@/lib/tessera-api';

interface TesseraEventCardProps {
  event: TesseraEvent;
  hasSlugCollision?: boolean;
}

export default function TesseraEventCard({
  event,
  hasSlugCollision = false,
}: TesseraEventCardProps) {
  // Get price display text
  const getPriceDisplay = () => {
    if (event.categories.length === 0) {
      return event.minPrice ? `£${event.minPrice}` : 'Price TBC';
    }
    
    if (event.categories.length === 1) {
      return `£${event.categories[0].price}`;
    }
    
    // Multiple ticket types - show range
    const prices = event.categories.map(t => t.price).sort((a, b) => a - b);
    const minPrice = prices[0];
    const maxPrice = prices[prices.length - 1];
    
    if (minPrice === maxPrice) {
      return `£${minPrice}`;
    }
    
    return `£${minPrice} - £${maxPrice}`;
  };

  // Format date for display (using London timezone for consistency with tickets)
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) {
      return 'Date TBC';
    }

    // Use Intl.DateTimeFormat with London timezone to match tickets website
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      month: 'short', 
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/London', // Consistent with tickets website
    }).format(date);
  };

  const displayState = resolveTesseraDisplayState(event, { hasSlugCollision });
  const displayDate =
    displayState.cardDisplayDate && isValidOccurrenceDate(displayState.cardDisplayDate)
      ? displayState.cardDisplayDate
      : null;

  const { bookingTarget, canJoinWaitlist } = displayState;
  const markedUnavailable = event.isSoldOut || !event.hasAvailableTickets;
  const showWaitlistCta = markedUnavailable && canJoinWaitlist;
  // Never let event.url bypass occurrence disambiguation or eligibility checks.
  const href = markedUnavailable
    ? getTesseraEventPageHref(event, { kind: hasSlugCollision ? 'event' : undefined })
    : bookingTarget.href;
  const ctaLabel = showWaitlistCta
    ? 'Sold out — details & waitlist'
    : markedUnavailable
      ? 'View details'
      : bookingTarget.kind === 'event-url' || bookingTarget.kind === 'booking'
        ? 'Get Tickets'
        : bookingTarget.kind === 'chooser'
          ? 'Choose date'
          : 'View details';

  return (
    <div className="bg-white rounded-lg shadow-lg overflow-hidden hover:shadow-xl transition-shadow duration-300 h-full flex flex-col">
      {/* Event Image with Price Badge */}
      <div className="relative aspect-[4/3] bg-gradient-to-br from-green-400 to-green-600">
        {event.coverImage ? (
          <Image 
            src={event.coverImage} 
            alt={event.title}
            fill
            className="object-cover"
            sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-green-400 to-green-600 flex items-center justify-center">
            <svg className="w-16 h-16 text-white opacity-50" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M4 3a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V5a2 2 0 00-2-2H4zm12 12H4l4-8 3 6 2-4 3 6z" clipRule="evenodd" />
            </svg>
          </div>
        )}
        
        {/* Price Badge */}
        <div className="absolute top-4 right-4">
          <div className="bg-white rounded-full px-3 py-1 shadow-lg">
            <span className="text-sm font-bold text-gray-900">{getPriceDisplay()}</span>
          </div>
        </div>
      </div>

      {/* Event Content */}
      <div className="p-4 flex-1 flex flex-col">
        {/* Event Title */}
        <h3 className="text-lg font-bold text-gray-900 mb-2 line-clamp-2 flex-shrink-0">
          {event.title}
        </h3>

        {/* Event Date */}
        <p className="text-sm text-gray-600 mb-4 flex-shrink-0">
          {displayDate ? formatDate(displayDate) : 'Date TBC'}
        </p>

        {/* CTA: sold-out still links to this site&apos;s event page (then waitlist on tickets) */}
        <div className="mt-auto">
          <Link
            href={href}
            className={`block w-full py-3 px-4 rounded-lg font-semibold text-sm text-center transition-colors ${
              showWaitlistCta
                ? 'bg-[#1f4d1a] hover:bg-[#163814] text-white shadow-md hover:shadow-lg'
                : 'bg-green-600 hover:bg-green-700 text-white'
            }`}
          >
            {ctaLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
