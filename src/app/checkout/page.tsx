'use client';

import Link from 'next/link';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';

export default function CheckoutPage() {
  return (
    <div className="min-h-screen bg-neutral-50">
      <Navbar />
      <main className="container mx-auto px-4 py-16">
        <div className="max-w-2xl mx-auto rounded-xl border border-neutral-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-3xl font-bold text-neutral-900 mb-4">
            Online checkout is currently unavailable
          </h1>
          <p className="text-neutral-700 mb-6">
            This legacy shop checkout has been retired and is not accepting payments or card
            details. Event tickets are booked separately through our events listings, and you can
            get in touch with our team for any other enquiries.
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-4">
            <Link
              href="/events"
              className="inline-flex items-center justify-center rounded-lg bg-[#1f4d1a] px-6 py-3 font-semibold text-white hover:bg-[#163814] transition-colors"
            >
              Browse Events
            </Link>
            <Link
              href="/contact"
              className="inline-flex items-center justify-center rounded-lg border border-neutral-300 px-6 py-3 font-semibold text-neutral-800 hover:bg-neutral-50 transition-colors"
            >
              Contact Us
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
