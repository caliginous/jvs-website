'use client';

import { useState, useRef } from 'react';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { Turnstile } from '@marsidev/react-turnstile';
import { getClientTurnstileSiteKey } from '@/lib/turnstileConfig';
import {
  NEWSLETTER_ACCEPTED_MESSAGE,
  NEWSLETTER_FAILURE_MESSAGE,
  NEWSLETTER_UNCERTAIN_MESSAGE,
  NewsletterAudienceKey,
  parseNewsletterApiResponse,
} from '@/lib/newsletterOutcome';

export default function SubscribePage() {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'success' | 'partial' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const turnstileRef = useRef<any>(null);
  const submittingRef = useRef(false);
  const [subscribeNewsletter, setSubscribeNewsletter] = useState(true);
  const [subscribeEvents, setSubscribeEvents] = useState(true);

  const resetTurnstile = () => {
    if (turnstileRef.current && typeof turnstileRef.current.reset === 'function') {
      turnstileRef.current.reset();
    }
    setTurnstileToken('');
  };

  const handleTurnstileSuccess = (token: string) => {
    setTurnstileToken(token);
  };

  const handleTurnstileError = () => {
    setTurnstileToken('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (submittingRef.current) {
      return;
    }

    if (!email || !email.includes('@')) {
      setSubmitStatus('error');
      setStatusMessage('Please enter a valid email and select at least one mailing list.');
      return;
    }

    if (!turnstileToken) {
      setSubmitStatus('error');
      setStatusMessage('Please complete the security verification and try again.');
      return;
    }

    if (!subscribeNewsletter && !subscribeEvents) {
      setSubmitStatus('error');
      setStatusMessage('Please enter a valid email and select at least one mailing list.');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitStatus('idle');
    setStatusMessage('');

    const submittedAudiences: NewsletterAudienceKey[] = [];
    if (subscribeNewsletter) submittedAudiences.push('newsletter');
    if (subscribeEvents) submittedAudiences.push('events');

    try {
      const response = await fetch('/api/newsletter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          turnstileToken,
          subscribeNewsletter,
          subscribeEvents
        }),
      });

      const raw = await response.json().catch(() => null);
      const parsed = parseNewsletterApiResponse(raw, response.status, submittedAudiences);

      if (parsed?.outcome === 'accepted') {
        setSubmitStatus('success');
        setStatusMessage(parsed.message);
        setEmail('');
      } else if (parsed?.outcome === 'partial') {
        setSubmitStatus('partial');
        setStatusMessage(parsed.message);
        // Keep email and only leave unresolved audience(s) selected for safe retry.
        setSubscribeNewsletter(parsed.failedAudiences.includes('newsletter'));
        setSubscribeEvents(parsed.failedAudiences.includes('events'));
      } else if (parsed) {
        setSubmitStatus('error');
        setStatusMessage(parsed.message);
      } else {
        // Malformed or contradictory server response after dispatch: do not clear email or change selections.
        setSubmitStatus('error');
        setStatusMessage(NEWSLETTER_UNCERTAIN_MESSAGE);
      }
    } catch {
      // Browser network failure after dispatch: outcome cannot be confirmed.
      setSubmitStatus('error');
      setStatusMessage(NEWSLETTER_UNCERTAIN_MESSAGE);
    } finally {
      resetTurnstile();
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      
      {/* Hero Section */}
      <section className="bg-[#E1F0D1] text-gray-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="text-center">
            <h1 className="text-4xl md:text-5xl font-bold mb-4">Stay Connected with JVS</h1>
            <p className="text-xl max-w-3xl mx-auto">
              Join our mailing lists to receive updates about events, news, and resources from the Jewish Vegetarian Society.
            </p>
          </div>
        </div>
      </section>

      <main className="max-w-4xl mx-auto px-4 py-12">
        {/* Mailing List Descriptions */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-12">
          {/* Newsletter */}
          <div className="bg-white rounded-lg shadow-lg p-6">
            <div className="flex items-center mb-4">
              <div className="w-12 h-12 bg-[#8BC34A] rounded-full flex items-center justify-center mr-4">
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
                </svg>
              </div>
              <h2 className="text-2xl font-bold text-gray-900">Newsletter</h2>
            </div>
            <p className="text-gray-600 mb-4">
              Our main newsletter keeps you informed about everything happening at JVS.
            </p>
            <ul className="text-gray-600 space-y-2">
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#8BC34A] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Latest articles and blog posts
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#8BC34A] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                New recipes and cooking tips
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#8BC34A] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Community news and updates
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#8BC34A] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Resources and educational content
              </li>
            </ul>
          </div>

          {/* Event Updates */}
          <div className="bg-white rounded-lg shadow-lg p-6">
            <div className="flex items-center mb-4">
              <div className="w-12 h-12 bg-[#4FC3F7] rounded-full flex items-center justify-center mr-4">
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
              </div>
              <h2 className="text-2xl font-bold text-gray-900">Event Updates</h2>
            </div>
            <p className="text-gray-600 mb-4">
              Be the first to know about our upcoming events and activities.
            </p>
            <ul className="text-gray-600 space-y-2">
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#4FC3F7] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Friday Night Dinners
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#4FC3F7] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Cooking classes and workshops
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#4FC3F7] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Festival celebrations
              </li>
              <li className="flex items-start">
                <svg className="w-5 h-5 text-[#4FC3F7] mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                </svg>
                Community gatherings and talks
              </li>
            </ul>
          </div>
        </div>

        {/* Subscription Form */}
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-xl mx-auto">
          <h2 className="text-2xl font-bold text-gray-900 mb-6 text-center">Subscribe Now</h2>
          
          {submitStatus === 'success' && (
            <div
              role="status"
              aria-live="polite"
              className="bg-green-100 border border-green-400 text-green-700 px-4 py-3 rounded mb-6"
            >
              <div className="flex items-center">
                <svg className="w-5 h-5 mr-2 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                {statusMessage || NEWSLETTER_ACCEPTED_MESSAGE}
              </div>
            </div>
          )}

          {submitStatus === 'partial' && (
            <div
              role="alert"
              aria-live="assertive"
              className="bg-yellow-100 border border-yellow-400 text-yellow-800 px-4 py-3 rounded mb-6"
            >
              <div className="flex items-center">
                <svg className="w-5 h-5 mr-2 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                </svg>
                {statusMessage}
              </div>
            </div>
          )}

          {submitStatus === 'error' && (
            <div
              role="alert"
              aria-live="assertive"
              className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-6"
            >
              {statusMessage || NEWSLETTER_FAILURE_MESSAGE}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
                Email Address
              </label>
              <input
                type="email"
                id="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-white text-gray-900 placeholder:text-gray-500 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#8BC34A] focus:border-transparent [color-scheme:light] disabled:bg-gray-100 disabled:text-gray-600 disabled:cursor-not-allowed"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-3">
                Select your mailing lists
              </label>
              <div className="space-y-3">
                <label className="flex items-center p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={subscribeNewsletter}
                    onChange={(e) => setSubscribeNewsletter(e.target.checked)}
                    disabled={isSubmitting}
                    className="w-5 h-5 rounded border-gray-300 text-[#8BC34A] focus:ring-[#8BC34A]"
                  />
                  <div className="ml-3">
                    <span className="font-medium text-gray-900">Newsletter</span>
                    <p className="text-sm text-gray-500">Articles, recipes, and community updates</p>
                  </div>
                </label>
                <label className="flex items-center p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={subscribeEvents}
                    onChange={(e) => setSubscribeEvents(e.target.checked)}
                    disabled={isSubmitting}
                    className="w-5 h-5 rounded border-gray-300 text-[#4FC3F7] focus:ring-[#4FC3F7]"
                  />
                  <div className="ml-3">
                    <span className="font-medium text-gray-900">Event Updates</span>
                    <p className="text-sm text-gray-500">Upcoming events, dinners, and workshops</p>
                  </div>
                </label>
              </div>
            </div>

            <div className="flex justify-center">
              {getClientTurnstileSiteKey() ? (
                <Turnstile
                  ref={turnstileRef}
                  siteKey={getClientTurnstileSiteKey()}
                  onSuccess={handleTurnstileSuccess}
                  onError={handleTurnstileError}
                  onExpire={handleTurnstileError}
                  options={{
                    theme: 'light',
                    size: 'normal'
                  }}
                />
              ) : (
                <p className="text-sm text-amber-700" role="alert">
                  Security verification is unavailable in this environment.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !email || !turnstileToken || (!subscribeNewsletter && !subscribeEvents)}
              className="w-full bg-[#8BC34A] hover:bg-[#558B2F] disabled:bg-gray-400 text-white font-semibold py-3 px-6 rounded-lg transition-colors disabled:cursor-not-allowed"
            >
              {isSubmitting ? 'Subscribing...' : 'Subscribe'}
            </button>
          </form>

          <p className="text-sm text-gray-500 text-center mt-6">
            We respect your privacy. Unsubscribe at any time.
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
