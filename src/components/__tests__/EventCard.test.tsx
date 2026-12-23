import React from 'react'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import EventCard from '../EventCard'
import type { EventProduct } from '@/lib/types'

jest.mock('next/link', () => {
  return ({ children, href }: { children: React.ReactNode; href: string }) => {
    return <a href={href}>{children}</a>
  }
})

const futureDate = '2027-07-15T18:00:00Z' // 19:00 BST (Europe/London)

const baseEvent: EventProduct = {
  id: '42',
  name: 'Summer Vegan Supper Club',
  price: '25',
  eventDate: futureDate,
  eventEndDate: '2027-07-15T21:00:00Z',
  eventVenue: 'Private Venue Address 123',
  eventPrice: '25',
  stockQuantity: 10,
  stockStatus: 'instock',
  purchasable: true,
  available: true,
  ticketTypes: [
    { label: 'Member', price: '20', available: true },
    { label: 'Non-Member', price: '25', available: true },
  ],
  featuredImageUrl: 'https://example.com/supper.jpg',
  url: 'https://tickets.jvs.org.uk/events/42',
}

describe('EventCard', () => {
  it('renders title, price range, London-formatted date, and omits private venue details', () => {
    render(<EventCard event={baseEvent} />)

    expect(screen.getByText('Summer Vegan Supper Club')).toBeInTheDocument()
    expect(screen.getByText('£20 - £25')).toBeInTheDocument()
    expect(screen.getByText(/Thu, 15 Jul 2027/)).toBeInTheDocument()
    expect(screen.getByText(/19:00/)).toBeInTheDocument()
    expect(screen.queryByText('Private Venue Address 123')).not.toBeInTheDocument()
  })

  it('links to the external event URL and enables Get Tickets when available', () => {
    render(<EventCard event={baseEvent} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button).toBeEnabled()
    expect(button.closest('a')).toHaveAttribute('href', 'https://tickets.jvs.org.uk/events/42')
  })

  it('falls back to /events/{id} when event.url is absent', () => {
    render(<EventCard event={{ ...baseEvent, url: undefined }} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button.closest('a')).toHaveAttribute('href', '/events/42')
  })

  it('disables the button and shows Sold Out when stockQuantity is 0', () => {
    render(<EventCard event={{ ...baseEvent, stockQuantity: 0, available: false }} />)

    const button = screen.getByRole('button', { name: 'Sold Out' })
    expect(button).toBeDisabled()
  })

  it('disables the Get Tickets button when available is false', () => {
    render(<EventCard event={{ ...baseEvent, available: false }} />)

    const button = screen.getByRole('button', { name: 'Get Tickets' })
    expect(button).toBeDisabled()
  })

  it('displays eventPrice fallback and £0 for free events when ticketTypes are absent', () => {
    const { rerender } = render(
      <EventCard event={{ ...baseEvent, ticketTypes: undefined, eventPrice: '15' }} />,
    )
    expect(screen.getByText('£15')).toBeInTheDocument()

    rerender(<EventCard event={{ ...baseEvent, ticketTypes: undefined, eventPrice: '' }} />)
    expect(screen.getByText('£0')).toBeInTheDocument()
  })

  it('renders image when present and placeholder when missing', () => {
    const { rerender } = render(<EventCard event={baseEvent} />)
    expect(screen.getByAltText('Summer Vegan Supper Club')).toBeInTheDocument()

    rerender(<EventCard event={{ ...baseEvent, featuredImageUrl: undefined, coverImage: undefined }} />)
    expect(screen.queryByAltText('Summer Vegan Supper Club')).not.toBeInTheDocument()
  })
})
