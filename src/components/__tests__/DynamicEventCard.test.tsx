import React from 'react'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import DynamicEventCard from '../DynamicEventCard'
import type { EventProduct } from '@/lib/types'

jest.mock('next/link', () => {
  return ({ children, href }: { children: React.ReactNode; href: string }) => {
    return <a href={href}>{children}</a>
  }
})

const futureDate = '2027-01-20T19:30:00Z' // 19:30 GMT (Europe/London)

const baseEvent: EventProduct = {
  id: '7',
  name: 'Winter Film Screening',
  price: '12',
  eventDate: futureDate,
  eventEndDate: '2027-01-20T22:00:00Z',
  eventVenue: 'Secret Venue Lane',
  eventPrice: '12',
  stockQuantity: 15,
  stockStatus: 'instock',
  purchasable: true,
  ticketTypes: [
    { label: 'Member', price: '10', available: true },
    { label: 'Non-Member', price: '12', available: true },
  ],
  featuredImageUrl: 'https://example.com/film.jpg',
  url: 'https://tickets.jvs.org.uk/events/7',
}

describe('DynamicEventCard', () => {
  it('renders title, price range, London-formatted date, and omits private venue details', () => {
    render(<DynamicEventCard event={baseEvent} />)

    expect(screen.getByText('Winter Film Screening')).toBeInTheDocument()
    expect(screen.getByText('£10 - £12')).toBeInTheDocument()
    expect(screen.getByText(/Wed, 20 Jan 2027/)).toBeInTheDocument()
    expect(screen.getByText(/19:30/)).toBeInTheDocument()
    expect(screen.queryByText('Secret Venue Lane')).not.toBeInTheDocument()
  })

  it('links to event.url and enables Get Tickets when purchasable', () => {
    render(<DynamicEventCard event={baseEvent} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button).toBeEnabled()
    expect(button.closest('a')).toHaveAttribute('href', 'https://tickets.jvs.org.uk/events/7')
  })

  it('falls back to /events/{id} when event.url is absent', () => {
    render(<DynamicEventCard event={{ ...baseEvent, url: undefined }} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button.closest('a')).toHaveAttribute('href', '/events/7')
  })

  it('disables the button and shows Sold Out when stockQuantity is 0', () => {
    render(<DynamicEventCard event={{ ...baseEvent, stockQuantity: 0, purchasable: false }} />)

    const button = screen.getByRole('button', { name: 'Sold Out' })
    expect(button).toBeDisabled()
  })

  it('disables the button when purchasable is false even with stock remaining', () => {
    render(<DynamicEventCard event={{ ...baseEvent, purchasable: false }} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button).toBeDisabled()
  })

  it('shows single ticket type, eventPrice fallback, and £0 for free events', () => {
    const { rerender } = render(
      <DynamicEventCard
        event={{ ...baseEvent, ticketTypes: [{ label: 'Standard', price: '18', available: true }] }}
      />,
    )
    expect(screen.getByText('£18')).toBeInTheDocument()

    rerender(
      <DynamicEventCard event={{ ...baseEvent, ticketTypes: undefined, eventPrice: '12' }} />,
    )
    expect(screen.getByText('£12')).toBeInTheDocument()

    rerender(
      <DynamicEventCard event={{ ...baseEvent, ticketTypes: undefined, eventPrice: '' }} />,
    )
    expect(screen.getByText('£0')).toBeInTheDocument()
  })

  it('renders image when present and omits it when missing', () => {
    const { rerender } = render(<DynamicEventCard event={baseEvent} />)
    expect(screen.getByAltText('Winter Film Screening')).toBeInTheDocument()

    rerender(
      <DynamicEventCard
        event={{ ...baseEvent, featuredImageUrl: undefined, coverImage: undefined }}
      />,
    )
    expect(screen.queryByAltText('Winter Film Screening')).not.toBeInTheDocument()
  })
})
