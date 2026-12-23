'use client';

import Link from 'next/link';

export default function ArticlesError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-neutral-50 flex items-center justify-center px-4 py-16">
      <div className="max-w-lg rounded-xl border border-neutral-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-2xl font-bold text-gray-900 mb-3">
          Unable to load articles right now
        </h1>
        <p className="text-gray-600 mb-6">
          We ran into a temporary issue retrieving articles. Please try again in a moment.
        </p>
        <div className="flex justify-center gap-4">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-lg bg-[#1f4d1a] px-5 py-2.5 font-semibold text-white hover:bg-[#163814]"
          >
            Try again
          </button>
          <Link
            href="/"
            className="rounded-lg border border-gray-300 px-5 py-2.5 font-semibold text-gray-800 hover:bg-gray-50"
          >
            Return home
          </Link>
        </div>
      </div>
    </div>
  );
}
