'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';
import { formatPublicResult, type RatingSummary } from '@/lib/recipes/ratingDisplay';
import { getClientTurnstileSiteKey } from '@/lib/turnstileConfig';

const SAVE_ERROR = "Couldn't save your rating. Please try again.";
const WIDGET_ERROR = "Couldn't load the rating check. Please try again.";
const RELOAD_OFFER = 'Reload to try again';
export const WIDGET_READY_WAIT_MS = 5000;
const STAR_PATH =
  'M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z';

type Status = 'loading' | 'ready' | 'unavailable';

function isSummary(value: unknown): value is RatingSummary {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<RatingSummary>;
  const averageOk =
    candidate.average === null || (typeof candidate.average === 'number' && Number.isFinite(candidate.average));
  const countOk = typeof candidate.count === 'number' && Number.isInteger(candidate.count) && candidate.count >= 0;
  const mineOk =
    candidate.mine === null ||
    (typeof candidate.mine === 'number' && Number.isInteger(candidate.mine) && candidate.mine >= 1 && candidate.mine <= 5);
  if (!averageOk || !countOk || !mineOk) return false;
  if (candidate.count === 0) return candidate.average === null && candidate.mine === null;
  return candidate.average !== null;
}

function starLabel(star: number): string {
  return star === 1 ? '1 star' : `${star} stars`;
}

class RatingErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <p className="mb-4 text-sm text-gray-600">Ratings unavailable</p>;
    }
    return this.props.children;
  }
}

function RecipeRatingControl({ recipeId }: { recipeId: string }) {
  const labelId = useId();
  const turnstileRef = useRef<TurnstileInstance | null>(null);
  const savingRef = useRef(false);
  const widgetReadyRef = useRef(false);
  const [status, setStatus] = useState<Status>('loading');
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [widgetReady, setWidgetReady] = useState(false);
  const [widgetFailed, setWidgetFailed] = useState(false);
  const [widgetTimedOut, setWidgetTimedOut] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [tabStop, setTabStop] = useState(1);
  const [announcement, setAnnouncement] = useState('');

  const markWidgetReady = useCallback(() => {
    widgetReadyRef.current = true;
    setWidgetReady(true);
    setWidgetFailed(false);
    setWidgetTimedOut(false);
    setAnnouncement((current) => (current === RELOAD_OFFER ? '' : current));
  }, []);

  const markWidgetFailed = useCallback(() => {
    widgetReadyRef.current = false;
    setWidgetReady(false);
    setWidgetFailed(true);
    setWidgetTimedOut(false);
    setAnnouncement(WIDGET_ERROR);
  }, []);

  const turnstileSiteKey = getClientTurnstileSiteKey();

  useEffect(() => {
    if (!turnstileSiteKey) {
      markWidgetFailed();
      return;
    }
    if (status !== 'ready' || widgetReady || widgetFailed) return;
    const timer = window.setTimeout(() => {
      setWidgetTimedOut(true);
      setAnnouncement(RELOAD_OFFER);
    }, WIDGET_READY_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [turnstileSiteKey, status, widgetReady, widgetFailed, markWidgetFailed]);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    setSummary(null);
    setPending(null);

    fetch(`/api/recipes/${encodeURIComponent(recipeId)}/rating`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('rating read failed');
        const body: unknown = await response.json();
        if (!isSummary(body)) throw new Error('rating payload invalid');
        return body;
      })
      .then((body) => {
        if (!active) return;
        setSummary(body);
        setTabStop(body.mine ?? 1);
        setStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        setStatus('unavailable');
      });

    return () => {
      active = false;
    };
  }, [recipeId]);

  async function choose(star: number) {
    if (savingRef.current || !summary || widgetFailed || !widgetReadyRef.current) return;
    if (summary.mine === star) return;

    savingRef.current = true;
    setSaving(true);
    setPending(star);
    setTabStop(star);
    setSaveError('');
    setAnnouncement('');

    try {
      const widget = turnstileRef.current;
      if (!widget) throw new Error('Turnstile is not ready');
      widget.reset();
      widget.execute();
      const token = await widget.getResponsePromise(30000);
      if (!token) throw new Error('Missing Turnstile token');

      const response = await fetch(`/api/recipes/${encodeURIComponent(recipeId)}/rating`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: star, turnstileToken: token }),
      });
      if (!response.ok) throw new Error('Rating was rejected');
      const body: unknown = await response.json();
      if (!isSummary(body)) throw new Error('Rating payload invalid');
      setSummary(body);
      setTabStop(body.mine ?? star);
      setSaveError('');
      setAnnouncement(`Your rating is ${body.mine} out of 5.`);
    } catch {
      setSaveError(SAVE_ERROR);
      setAnnouncement(SAVE_ERROR);
    } finally {
      savingRef.current = false;
      setSaving(false);
      setPending(null);
    }
  }

  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    const current = Number((event.target as HTMLElement).dataset.star);
    if (!Number.isInteger(current)) return;

    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current === 5 ? 1 : current + 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current === 1 ? 5 : current - 1;
    else if (event.key === 'Home') next = 1;
    else if (event.key === 'End') next = 5;
    else return;

    event.preventDefault();
    setTabStop(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-star="${next}"]`)?.focus();
  }

  const shown = pending ?? summary?.mine ?? 0;
  const publicText =
    status === 'unavailable' ? 'Ratings unavailable' : summary ? formatPublicResult(summary) : '';
  const controlLabel = summary?.mine == null ? 'Rate this recipe' : 'Your rating';

  return (
    <div className="mb-4 min-h-10">
      {status === 'loading' ? (
        <p className="sr-only">Loading ratings</p>
      ) : (
        <p className="text-sm text-gray-600">{publicText}</p>
      )}

      {status === 'ready' && summary ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span id={labelId} className="text-sm font-medium text-green-700">
            {controlLabel}
          </span>
          <div
            role="radiogroup"
            aria-labelledby={labelId}
            aria-busy={saving}
            className="flex"
            onKeyDown={moveFocus}
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const filled = shown > 0 && star <= shown;
              return (
                <button
                  key={star}
                  type="button"
                  role="radio"
                  aria-checked={shown === star}
                  aria-label={starLabel(star)}
                  data-star={star}
                  tabIndex={tabStop === star ? 0 : -1}
                  disabled={saving || !widgetReady || widgetFailed}
                  onClick={() => {
                    void choose(star);
                  }}
                  className="rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 disabled:cursor-default"
                >
                  <svg
                    aria-hidden="true"
                    className={`h-5 w-5 ${filled ? 'text-yellow-400' : 'text-gray-300'}`}
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path d={STAR_PATH} />
                  </svg>
                </button>
              );
            })}
          </div>
          {saveError ? <p className="w-full text-sm text-red-700">{saveError}</p> : null}
          {widgetFailed ? <p className="w-full text-sm text-red-700">{WIDGET_ERROR}</p> : null}
          {widgetTimedOut ? (
            <button
              type="button"
              className="w-full text-left text-sm font-medium text-green-700 underline"
              onClick={() => window.location.reload()}
            >
              {RELOAD_OFFER}
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {turnstileSiteKey ? (
        <Turnstile
          ref={turnstileRef}
          siteKey={turnstileSiteKey}
          onWidgetLoad={markWidgetReady}
          onUnsupported={markWidgetFailed}
          scriptOptions={{ onError: markWidgetFailed }}
          options={{
            theme: 'light',
            execution: 'execute',
            appearance: 'interaction-only',
          }}
        />
      ) : null}
    </div>
  );
}

export default function RecipeRating({ recipeId }: { recipeId: string }) {
  return (
    <RatingErrorBoundary>
      <RecipeRatingControl recipeId={recipeId} />
    </RatingErrorBoundary>
  );
}
