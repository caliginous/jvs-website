import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import {
  NEWSLETTER_ACCEPTED_MESSAGE,
  NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE,
  NEWSLETTER_UNCERTAIN_MESSAGE,
  NEWSLETTER_VERIFICATION_FAILURE_MESSAGE,
} from '@/lib/newsletterOutcome';

const mockTrackContactFormSubmit = jest.fn();
const mockTurnstileReset = jest.fn();
let turnstileCallbacks: { onSuccess?: (token: string) => void; onError?: () => void; onExpire?: () => void } = {};
let turnstileRenderCount = 0;

jest.mock('@/lib/analytics', () => ({
  trackContactFormSubmit: (...args: unknown[]) => mockTrackContactFormSubmit(...args),
}));

jest.mock('@/components/Navbar', () => {
  function MockNavbar() {
    return <nav />;
  }
  return MockNavbar;
});

jest.mock('@/components/Footer', () => {
  function MockFooter() {
    return <footer />;
  }
  return MockFooter;
});

jest.mock('@/hooks/useEmailSettings', () => ({
  useEmailSettings: () => ({ infoEmail: 'info@jvs.org.uk', loading: false }),
}));

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@marsidev/react-turnstile', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    Turnstile: ReactActual.forwardRef(function MockTurnstile(
      props: {
        onSuccess?: (token: string) => void;
        onError?: () => void;
        onExpire?: () => void;
      },
      ref: React.Ref<{ reset: () => void }>,
    ) {
      turnstileRenderCount += 1;
      turnstileCallbacks = {
        onSuccess: props.onSuccess,
        onError: props.onError,
        onExpire: props.onExpire,
      };
      ReactActual.useImperativeHandle(ref, () => ({
        reset: () => mockTurnstileReset(),
      }));
      return (
        <button
          type="button"
          data-testid={`turnstile-solve-${turnstileRenderCount}`}
          onClick={() => props.onSuccess?.(`fresh-token-${turnstileRenderCount}`)}
        >
          Solve Turnstile
        </button>
      );
    }),
  };
});

import ContactPage from '@/app/contact/page';
import ContactZoePage from '@/app/contactzoe/page';
import VenueHirePage from '@/app/venue-hire/page';
import SubscribePage from '@/app/subscribe/page';
import MagazineSearchPage from '@/app/magazine/search/page';

// Import Footer without the module mock above using jest.requireActual.
const RealFooter = jest.requireActual('@/components/Footer').default;

function captureConsole() {
  const entries: string[] = [];
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origErr = console.error;
  const push = (...args: unknown[]) => {
    entries.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
  console.log = push;
  console.info = push;
  console.warn = push;
  console.error = push;
  return {
    entries,
    restore: () => {
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origErr;
    },
  };
}

function solveTurnstile(token = 'tok-1') {
  act(() => {
    turnstileCallbacks.onSuccess?.(token);
  });
}

function mockJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('P0-09 client submission forms', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    turnstileCallbacks = {};
    turnstileRenderCount = 0;
    global.fetch = jest.fn();
  });

  describe('ContactPage', () => {
    const SYNTH_NAME = 'SYNTH-CONTACT-NAME';
    const SYNTH_EMAIL = 'synth-contact@example.com';
    const SYNTH_MSG = 'SYNTH-CONTACT-MESSAGE';

    function fillContactForm() {
      fireEvent.change(screen.getByLabelText(/name/i), { target: { value: SYNTH_NAME } });
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: SYNTH_EMAIL } });
      fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'general' } });
      fireEvent.change(screen.getByLabelText(/message/i), { target: { value: SYNTH_MSG } });
    }

    it('preserves entered data, resets Turnstile, skips analytics, and logs no PII on failure', async () => {
      const log = captureConsole();
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(502, {
          ok: false,
          outcome: 'rejected',
          error: "We couldn't confirm that your message was sent. Please try again or email info@jvs.org.uk.",
        }),
      );

      try {
        render(<ContactPage />);
        fillContactForm();
        solveTurnstile('tok-fail');

        const submitBtn = screen.getByRole('button', { name: /send message/i });
        expect(submitBtn).toBeEnabled();
        fireEvent.click(submitBtn);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/couldn't confirm that your message was sent/i);
        expect(screen.getByLabelText(/name/i)).toHaveValue(SYNTH_NAME);
        expect(screen.getByLabelText(/email/i)).toHaveValue(SYNTH_EMAIL);
        expect(screen.getByLabelText(/message/i)).toHaveValue(SYNTH_MSG);
        expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
        expect(submitBtn).toBeDisabled();
        expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();

        const joinedLogs = log.entries.join('\n');
        expect(joinedLogs).not.toContain(SYNTH_NAME);
        expect(joinedLogs).not.toContain(SYNTH_EMAIL);
        expect(joinedLogs).not.toContain(SYNTH_MSG);
      } finally {
        log.restore();
      }
    });

    it('clears form, shows status, resets Turnstile, and fires analytics once on 200 accepted', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(200, { ok: true, outcome: 'accepted', message: 'Message sent successfully' }),
      );

      render(<ContactPage />);
      fillContactForm();
      solveTurnstile('tok-ok');

      fireEvent.click(screen.getByRole('button', { name: /send message/i }));

      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent(/thank you for your message/i);
      expect(screen.getByLabelText(/name/i)).toHaveValue('');
      expect(screen.getByLabelText(/email/i)).toHaveValue('');
      expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(mockTrackContactFormSubmit).toHaveBeenCalledTimes(1);
        expect(mockTrackContactFormSubmit).toHaveBeenCalledWith({
          formType: 'general_contact',
          userType: 'new',
          inquiryType: 'general',
        });
      });
    });

    it('prevents duplicate submissions during rapid repeated clicks while request is in flight', async () => {
      let resolveFetch!: (value: Response) => void;
      (global.fetch as jest.Mock).mockImplementationOnce(
        () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
      );

      render(<ContactPage />);
      fillContactForm();
      solveTurnstile('tok-race');

      const form = screen.getByRole('button', { name: /send message/i }).closest('form')!;
      fireEvent.submit(form);
      fireEvent.submit(form);
      expect(global.fetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveFetch(mockJsonResponse(200, { ok: true, outcome: 'accepted', message: 'Message sent successfully' }));
      });
      await screen.findByRole('status');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('ContactZoePage', () => {
    it('retains fields, shows zoe@jvs.org.uk alert, resets Turnstile, and logs no PII on failure', async () => {
      const log = captureConsole();
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(503, {
          ok: false,
          outcome: 'unavailable',
          error: "We couldn't confirm that your message was sent. Please try again or email zoe@jvs.org.uk.",
        }),
      );

      try {
        render(<ContactZoePage />);
        fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'SYNTH-ZOE-NAME' } });
        fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'synth-zoe@example.com' } });
        fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'Hello' } });
        fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'SYNTH-ZOE-MSG' } });
        solveTurnstile('tok-zoe');

        const btn = screen.getByRole('button', { name: /send message/i });
        fireEvent.click(btn);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/zoe@jvs\.org\.uk/i);
        expect(screen.getByLabelText(/name/i)).toHaveValue('SYNTH-ZOE-NAME');
        expect(screen.getByLabelText(/email/i)).toHaveValue('synth-zoe@example.com');
        expect(btn).toBeDisabled();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(1);

        const joinedLogs = log.entries.join('\n');
        expect(joinedLogs).not.toContain('synth-zoe@example.com');
        expect(joinedLogs).not.toContain('SYNTH-ZOE-MSG');
      } finally {
        log.restore();
      }
    });
  });

  describe('VenueHirePage', () => {
    it('retains fields, skips analytics, and resets Turnstile on failure', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(503, {
          ok: false,
          outcome: 'timeout',
          error: "We couldn't confirm that your message was sent. Please try again or email info@jvs.org.uk.",
        }),
      );

      render(<VenueHirePage />);
      fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'SYNTH-VH-NAME' } });
      fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'synth-vh@example.com' } });
      fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '07700900001' } });
      fireEvent.change(screen.getByLabelText(/which spaces/i), { target: { value: 'The Main Hall' } });
      fireEvent.change(screen.getByLabelText(/preferred dates/i), { target: { value: '20 May 2027' } });
      fireEvent.change(screen.getByLabelText(/preferred times/i), { target: { value: '10am-2pm' } });
      fireEvent.change(screen.getByLabelText(/tell us about your event/i), { target: { value: 'SYNTH-VH-MSG' } });
      solveTurnstile('tok-vh');

      const btn = screen.getByRole('button', { name: /request quote/i });
      fireEvent.click(btn);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/couldn't confirm that your message was sent/i);
      expect(screen.getByLabelText(/full name/i)).toHaveValue('SYNTH-VH-NAME');
      expect(screen.getByLabelText(/email address/i)).toHaveValue('synth-vh@example.com');
      expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
      expect(btn).toBeDisabled();
      expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();
    });
  });

  describe('SubscribePage', () => {
    it('handles partial failure by unchecking accepted list and retrying only unresolved audience', async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          mockJsonResponse(207, {
            outcome: 'partial',
            acceptedAudiences: ['newsletter'],
            failedAudiences: ['events'],
            uncertain: false,
            message: 'We processed your Newsletter request, but could not confirm your Event Updates request.',
          }),
        )
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            outcome: 'accepted',
            acceptedAudiences: ['events'],
            failedAudiences: [],
            uncertain: false,
            message: NEWSLETTER_ACCEPTED_MESSAGE,
          }),
        );

      render(<SubscribePage />);
      const emailInput = screen.getByLabelText(/email address/i);
      const newsletterCb = screen.getByLabelText(/newsletter/i);
      const eventsCb = screen.getByLabelText(/event updates/i);
      fireEvent.change(emailInput, { target: { value: 'synth-sub@example.com' } });
      solveTurnstile('tok-sub-1');

      const btn = screen.getByRole('button', { name: /^subscribe$/i });
      fireEvent.click(btn);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/event updates/i);
      expect(alert.textContent?.toLowerCase()).not.toContain('already subscribed');
      expect(emailInput).toHaveValue('synth-sub@example.com');
      expect(newsletterCb).not.toBeChecked();
      expect(eventsCb).toBeChecked();
      expect(btn).toBeDisabled();
      expect(mockTurnstileReset).toHaveBeenCalledTimes(1);

      // Fresh verification allows retry of unresolved audience ONLY.
      solveTurnstile('tok-sub-2');
      expect(btn).toBeEnabled();
      fireEvent.click(btn);

      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent(NEWSLETTER_ACCEPTED_MESSAGE);
      expect(emailInput).toHaveValue('');

      const retryBody = JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body);
      expect(retryBody.subscribeNewsletter).toBe(false);
      expect(retryBody.subscribeEvents).toBe(true);
      expect(retryBody.turnstileToken).toBe('tok-sub-2');
    });

    it('shows uncertain message and keeps email on uncertain 503 response', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(503, {
          outcome: 'unavailable',
          acceptedAudiences: [],
          failedAudiences: ['newsletter', 'events'],
          uncertain: true,
          phase: 'provider',
        }),
      );

      render(<SubscribePage />);
      const emailInput = screen.getByLabelText(/email address/i);
      fireEvent.change(emailInput, { target: { value: 'synth-uncertain@example.com' } });
      solveTurnstile('tok-unc');

      fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
      expect(emailInput).toHaveValue('synth-uncertain@example.com');
      expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
    });

    it('rejects contradictory HTTP 200 and HTTP 500 partial payloads without clearing email or changing checkboxes', async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            outcome: 'accepted',
            acceptedAudiences: [],
            failedAudiences: ['events'],
            uncertain: true,
          }),
        )
        .mockResolvedValueOnce(
          mockJsonResponse(500, {
            outcome: 'partial',
            acceptedAudiences: ['newsletter'],
            failedAudiences: ['newsletter'],
          }),
        );

      render(<SubscribePage />);
      const emailInput = screen.getByLabelText(/email address/i);
      const newsletterCb = screen.getByLabelText(/newsletter/i);
      const eventsCb = screen.getByLabelText(/event updates/i);
      fireEvent.change(emailInput, { target: { value: 'synth-bad@example.com' } });
      solveTurnstile('tok-bad-1');
      fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));

      const alert1 = await screen.findByRole('alert');
      expect(alert1).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
      expect(emailInput).toHaveValue('synth-bad@example.com');
      expect(newsletterCb).toBeChecked();
      expect(eventsCb).toBeChecked();

      solveTurnstile('tok-bad-2');
      fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));

      const alert2 = await screen.findByRole('alert');
      expect(alert2).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
      expect(emailInput).toHaveValue('synth-bad@example.com');
      expect(newsletterCb).toBeChecked();
      expect(eventsCb).toBeChecked();
    });

    it('distinguishes partial uncertain (inbox guidance) from pre-provider verification unavailability', async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          mockJsonResponse(207, {
            outcome: 'partial',
            acceptedAudiences: ['newsletter'],
            failedAudiences: ['events'],
            uncertainAudiences: ['events'],
            uncertain: true,
            phase: 'provider',
          }),
        )
        .mockResolvedValueOnce(
          mockJsonResponse(503, {
            outcome: 'unavailable',
            acceptedAudiences: [],
            failedAudiences: [],
            uncertain: false,
            phase: 'verification',
          }),
        );

      render(<SubscribePage />);
      const emailInput = screen.getByLabelText(/email address/i);
      const newsletterCb = screen.getByLabelText(/newsletter/i);
      const eventsCb = screen.getByLabelText(/event updates/i);
      fireEvent.change(emailInput, { target: { value: 'synth-phase@example.com' } });
      solveTurnstile('tok-p1');
      fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));

      const partialAlert = await screen.findByRole('alert');
      expect(partialAlert).toHaveTextContent(NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE);
      expect(emailInput).toHaveValue('synth-phase@example.com');
      expect(newsletterCb).not.toBeChecked();
      expect(eventsCb).toBeChecked();

      solveTurnstile('tok-p2');
      fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));

      const verifyAlert = await screen.findByRole('alert');
      expect(verifyAlert).toHaveTextContent(NEWSLETTER_VERIFICATION_FAILURE_MESSAGE);
      expect(verifyAlert.textContent?.toLowerCase()).not.toContain('inbox');
      expect(eventsCb).toBeChecked();
    });
  });

  describe('Footer newsletter form', () => {
    it('handles partial failure in reverse direction and retries only newsletter audience', async () => {
      const log = captureConsole();
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          mockJsonResponse(207, {
            outcome: 'partial',
            acceptedAudiences: ['events'],
            failedAudiences: ['newsletter'],
            uncertain: false,
            message: 'We processed your Event Updates request, but could not confirm your Newsletter request.',
          }),
        )
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            outcome: 'accepted',
            acceptedAudiences: ['newsletter'],
            failedAudiences: [],
            uncertain: false,
            message: NEWSLETTER_ACCEPTED_MESSAGE,
          }),
        );

      try {
        render(<RealFooter />);
        const emailInput = screen.getByPlaceholderText(/enter your email/i);
        const checkboxes = screen.getAllByRole('checkbox');
        const newsletterCb = checkboxes[0];
        const eventsCb = checkboxes[1];

        fireEvent.change(emailInput, { target: { value: 'synth-footer@example.com' } });
        solveTurnstile('tok-foot-1');

        const btn = screen.getByRole('button', { name: /^subscribe$/i });
        fireEvent.click(btn);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/newsletter/i);
        expect(alert.textContent?.toLowerCase()).not.toContain('already subscribed');
        expect(emailInput).toHaveValue('synth-footer@example.com');
        expect(newsletterCb).toBeChecked();
        expect(eventsCb).not.toBeChecked();
        expect(btn).toBeDisabled();

        solveTurnstile('tok-foot-2');
        fireEvent.click(btn);

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent(NEWSLETTER_ACCEPTED_MESSAGE);
        expect(emailInput).toHaveValue('');

        const retryBody = JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body);
        expect(retryBody.subscribeNewsletter).toBe(true);
        expect(retryBody.subscribeEvents).toBe(false);
        expect(log.entries.join('\n')).not.toContain('synth-footer@example.com');
      } finally {
        log.restore();
      }
    });

    it('rejects contradictory payloads and uses uncertainty guidance on browser network failure', async () => {
      const log = captureConsole();
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          mockJsonResponse(200, {
            outcome: 'accepted',
            acceptedAudiences: [],
            failedAudiences: ['events'],
            uncertain: true,
          }),
        )
        .mockRejectedValueOnce(new Error('network boom synth-footer-err@example.com'));

      try {
        render(<RealFooter />);
        const emailInput = screen.getByPlaceholderText(/enter your email/i);
        const checkboxes = screen.getAllByRole('checkbox');
        fireEvent.change(emailInput, { target: { value: 'synth-footer-err@example.com' } });
        solveTurnstile('tok-foot-bad');

        fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));
        const alert1 = await screen.findByRole('alert');
        expect(alert1).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
        expect(emailInput).toHaveValue('synth-footer-err@example.com');
        expect(checkboxes[0]).toBeChecked();
        expect(checkboxes[1]).toBeChecked();

        solveTurnstile('tok-foot-net');
        fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));
        const alert2 = await screen.findByRole('alert');
        expect(alert2).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
        expect(emailInput).toHaveValue('synth-footer-err@example.com');
        expect(mockTurnstileReset).toHaveBeenCalledTimes(2);
        expect(log.entries.join('\n')).not.toContain('synth-footer-err@example.com');
      } finally {
        log.restore();
      }
    });
  });

  describe('P009-07 & P009-10 enquiry strict contracts and in-flight field protection', () => {
    it('rejects contradictory 200 { ok: true, outcome: rejected } on all three enquiry forms without clearing or analytics', async () => {
      // Contact
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(200, { ok: true, outcome: 'rejected' }),
      );
      const { unmount: unmount1 } = render(<ContactPage />);
      fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'C Name' } });
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'c@example.com' } });
      fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'general' } });
      fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'C Msg' } });
      solveTurnstile('tok-c-bad');
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      await screen.findByRole('alert');
      expect(screen.getByLabelText(/message/i)).toHaveValue('C Msg');
      expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();
      unmount1();

      // Contact Zoe
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(200, { ok: true, outcome: 'rejected' }),
      );
      const { unmount: unmount2 } = render(<ContactZoePage />);
      fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Z Name' } });
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'z@example.com' } });
      fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'Hi' } });
      fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'Z Msg' } });
      solveTurnstile('tok-z-bad');
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      await screen.findByRole('alert');
      expect(screen.getByLabelText(/message/i)).toHaveValue('Z Msg');
      unmount2();

      // Venue Hire
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockJsonResponse(200, { ok: true, outcome: 'rejected' }),
      );
      render(<VenueHirePage />);
      fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'V Name' } });
      fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'v@example.com' } });
      fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '07700900002' } });
      fireEvent.change(screen.getByLabelText(/which spaces/i), { target: { value: 'The Main Hall' } });
      fireEvent.change(screen.getByLabelText(/preferred dates/i), { target: { value: '20 May 2027' } });
      fireEvent.change(screen.getByLabelText(/preferred times/i), { target: { value: '10am-2pm' } });
      fireEvent.change(screen.getByLabelText(/tell us about your event/i), { target: { value: 'V Msg' } });
      solveTurnstile('tok-v-bad');
      fireEvent.click(screen.getByRole('button', { name: /request quote/i }));
      await screen.findByRole('alert');
      expect(screen.getByLabelText(/tell us about your event/i)).toHaveValue('V Msg');
      expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();
    });

    it('disables editable fields while submissions are in flight and re-enables after settlement on all three enquiry forms', async () => {
      // Contact
      let resolveContact!: (v: Response) => void;
      (global.fetch as jest.Mock).mockImplementationOnce(
        () => new Promise<Response>((resolve) => { resolveContact = resolve; }),
      );
      const { unmount: unmount1 } = render(<ContactPage />);
      fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'C Name' } });
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'c@example.com' } });
      fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'general' } });
      fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'Initial msg' } });
      solveTurnstile('tok-c-def');
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      expect(screen.getByLabelText(/message/i)).toBeDisabled();
      expect(screen.getByLabelText(/name/i)).toBeDisabled();
      await act(async () => {
        resolveContact(mockJsonResponse(200, { ok: true, outcome: 'accepted' }));
      });
      await screen.findByRole('status');
      expect(screen.getByLabelText(/message/i)).toBeEnabled();
      expect(screen.getByLabelText(/message/i)).toHaveValue('');
      await waitFor(() => expect(mockTrackContactFormSubmit).toHaveBeenCalledTimes(1));
      unmount1();

      // Contact Zoe
      let resolveZoe!: (v: Response) => void;
      (global.fetch as jest.Mock).mockImplementationOnce(
        () => new Promise<Response>((resolve) => { resolveZoe = resolve; }),
      );
      const { unmount: unmount2 } = render(<ContactZoePage />);
      fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'Z Name' } });
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'z@example.com' } });
      fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'Hi' } });
      fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'Zoe initial' } });
      solveTurnstile('tok-z-def');
      fireEvent.click(screen.getByRole('button', { name: /send message/i }));
      expect(screen.getByLabelText(/message/i)).toBeDisabled();
      await act(async () => {
        resolveZoe(mockJsonResponse(200, { ok: true, outcome: 'accepted' }));
      });
      await screen.findByRole('status');
      expect(screen.getByLabelText(/message/i)).toBeEnabled();
      expect(screen.getByLabelText(/message/i)).toHaveValue('');
      unmount2();

      // Venue Hire
      let resolveVh!: (v: Response) => void;
      (global.fetch as jest.Mock).mockImplementationOnce(
        () => new Promise<Response>((resolve) => { resolveVh = resolve; }),
      );
      render(<VenueHirePage />);
      fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'V Name' } });
      fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'v@example.com' } });
      fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '07700900002' } });
      fireEvent.change(screen.getByLabelText(/which spaces/i), { target: { value: 'The Main Hall' } });
      fireEvent.change(screen.getByLabelText(/preferred dates/i), { target: { value: '20 May 2027' } });
      fireEvent.change(screen.getByLabelText(/preferred times/i), { target: { value: '10am-2pm' } });
      fireEvent.change(screen.getByLabelText(/tell us about your event/i), { target: { value: 'VH initial' } });
      solveTurnstile('tok-v-def');
      fireEvent.click(screen.getByRole('button', { name: /request quote/i }));
      expect(screen.getByLabelText(/tell us about your event/i)).toBeDisabled();
      await act(async () => {
        resolveVh(mockJsonResponse(200, { ok: true, outcome: 'accepted' }));
      });
      await screen.findByRole('status');
      expect(screen.getByLabelText(/tell us about your event/i)).toBeEnabled();
      expect(screen.getByLabelText(/tell us about your event/i)).toHaveValue('');
    });
  });

  describe('P0-09 Review 2 residual strict response regressions', () => {
    it.each([
      { name: 'success=false', payload: { ok: true, outcome: 'accepted', success: false } },
      { name: 'uncertain="true"', payload: { ok: true, outcome: 'accepted', uncertain: 'true' } },
    ])('rejects contradictory 200 enquiry payload ($name) across all three enquiry forms', async ({ payload }) => {
      const log = captureConsole();
      try {
        // ContactPage
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockJsonResponse(200, payload));
        const { unmount: u1 } = render(<ContactPage />);
        fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'SYNTH-R2-C' } });
        fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'synth-r2-c@example.com' } });
        fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'general' } });
        fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'SYNTH-R2-C-MSG' } });
        solveTurnstile('tok-r2-c');
        fireEvent.click(screen.getByRole('button', { name: /send message/i }));
        await screen.findByRole('alert');
        expect(screen.getByLabelText(/message/i)).toHaveValue('SYNTH-R2-C-MSG');
        expect(screen.getByLabelText(/message/i)).toBeEnabled();
        expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        u1();

        // ContactZoePage
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockJsonResponse(200, payload));
        const { unmount: u2 } = render(<ContactZoePage />);
        fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'SYNTH-R2-Z' } });
        fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'synth-r2-z@example.com' } });
        fireEvent.change(screen.getByLabelText(/subject/i), { target: { value: 'Hello' } });
        fireEvent.change(screen.getByLabelText(/message/i), { target: { value: 'SYNTH-R2-Z-MSG' } });
        solveTurnstile('tok-r2-z');
        fireEvent.click(screen.getByRole('button', { name: /send message/i }));
        await screen.findByRole('alert');
        expect(screen.getByLabelText(/message/i)).toHaveValue('SYNTH-R2-Z-MSG');
        expect(screen.getByLabelText(/message/i)).toBeEnabled();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(2);
        expect(global.fetch).toHaveBeenCalledTimes(2);
        u2();

        // VenueHirePage
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockJsonResponse(200, payload));
        render(<VenueHirePage />);
        fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'SYNTH-R2-V' } });
        fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'synth-r2-v@example.com' } });
        fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '07700900003' } });
        fireEvent.change(screen.getByLabelText(/which spaces/i), { target: { value: 'The Main Hall' } });
        fireEvent.change(screen.getByLabelText(/preferred dates/i), { target: { value: '21 May 2027' } });
        fireEvent.change(screen.getByLabelText(/preferred times/i), { target: { value: '10am-2pm' } });
        fireEvent.change(screen.getByLabelText(/tell us about your event/i), { target: { value: 'SYNTH-R2-V-MSG' } });
        solveTurnstile('tok-r2-v');
        fireEvent.click(screen.getByRole('button', { name: /request quote/i }));
        await screen.findByRole('alert');
        expect(screen.getByLabelText(/tell us about your event/i)).toHaveValue('SYNTH-R2-V-MSG');
        expect(screen.getByLabelText(/tell us about your event/i)).toBeEnabled();
        expect(mockTrackContactFormSubmit).not.toHaveBeenCalled();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(3);
        expect(global.fetch).toHaveBeenCalledTimes(3);

        const logs = log.entries.join('\n');
        expect(logs).not.toContain('SYNTH-R2-C');
        expect(logs).not.toContain('synth-r2-z@example.com');
        expect(logs).not.toContain('SYNTH-R2-V-MSG');
      } finally {
        log.restore();
      }
    });

    it.each([
      {
        name: 'Case A: accepted with ok=false',
        status: 200,
        payload: {
          outcome: 'accepted',
          phase: 'provider',
          acceptedAudiences: ['newsletter', 'events'],
          failedAudiences: [],
          uncertainAudiences: [],
          uncertain: false,
          ok: false,
        },
      },
      {
        name: 'Case B: accepted with phase=verification',
        status: 200,
        payload: {
          outcome: 'accepted',
          phase: 'verification',
          acceptedAudiences: ['newsletter', 'events'],
          failedAudiences: [],
          uncertainAudiences: [],
          uncertain: false,
        },
      },
      {
        name: 'Case C: accepted with uncertain="true"',
        status: 200,
        payload: {
          outcome: 'accepted',
          phase: 'provider',
          acceptedAudiences: ['newsletter', 'events'],
          failedAudiences: [],
          uncertainAudiences: [],
          uncertain: 'true',
        },
      },
      {
        name: 'Case D: partial with phase=config',
        status: 207,
        payload: {
          outcome: 'partial',
          phase: 'config',
          acceptedAudiences: ['newsletter'],
          failedAudiences: ['events'],
          uncertainAudiences: [],
          uncertain: false,
        },
      },
      {
        name: 'Case E: partial with uncertainAudiences=[events] and uncertain=false',
        status: 207,
        payload: {
          outcome: 'partial',
          phase: 'provider',
          acceptedAudiences: ['newsletter'],
          failedAudiences: ['events'],
          uncertainAudiences: ['events'],
          uncertain: false,
        },
      },
    ])('rejects inconsistent newsletter payload ($name) on both SubscribePage and Footer without clearing email or changing checkboxes', async ({ status, payload }) => {
      const log = captureConsole();
      try {
        // SubscribePage
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockJsonResponse(status, payload));
        const { unmount } = render(<SubscribePage />);
        const subEmail = screen.getByLabelText(/email address/i);
        const subNl = screen.getByLabelText(/newsletter/i);
        const subEv = screen.getByLabelText(/event updates/i);
        fireEvent.change(subEmail, { target: { value: 'synth-r2-sub@example.com' } });
        solveTurnstile('tok-r2-sub');
        fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));
        const subAlert = await screen.findByRole('alert');
        expect(subAlert).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
        expect(subEmail).toHaveValue('synth-r2-sub@example.com');
        expect(subNl).toBeChecked();
        expect(subEv).toBeChecked();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        unmount();

        // Footer
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockJsonResponse(status, payload));
        render(<RealFooter />);
        const footEmail = screen.getByPlaceholderText(/enter your email/i);
        const footCbs = screen.getAllByRole('checkbox');
        fireEvent.change(footEmail, { target: { value: 'synth-r2-foot@example.com' } });
        solveTurnstile('tok-r2-foot');
        fireEvent.click(screen.getByRole('button', { name: /^subscribe$/i }));
        const footAlert = await screen.findByRole('alert');
        expect(footAlert).toHaveTextContent(NEWSLETTER_UNCERTAIN_MESSAGE);
        expect(footEmail).toHaveValue('synth-r2-foot@example.com');
        expect(footCbs[0]).toBeChecked();
        expect(footCbs[1]).toBeChecked();
        expect(mockTurnstileReset).toHaveBeenCalledTimes(2);
        expect(global.fetch).toHaveBeenCalledTimes(2);

        const logs = log.entries.join('\n');
        expect(logs).not.toContain('synth-r2-sub@example.com');
        expect(logs).not.toContain('synth-r2-foot@example.com');
      } finally {
        log.restore();
      }
    });
  });

  describe('P0-11B light-surface form readability in dark mode', () => {
    function expectReadableLightControl(element: HTMLElement) {
      expect(element).toHaveClass('bg-white');
      expect(element).toHaveClass('text-gray-900');
      expect(element).toHaveClass('placeholder:text-gray-500');
      expect(element).toHaveClass('[color-scheme:light]');
      expect(element).toHaveClass('disabled:bg-gray-100');
      expect(element).toHaveClass('disabled:text-gray-600');
    }

    it('applies explicit readable light-surface classes to ContactPage controls', () => {
      render(<ContactPage />);
      expectReadableLightControl(screen.getByLabelText(/name/i));
      expectReadableLightControl(screen.getByLabelText(/email/i));
      expectReadableLightControl(screen.getByLabelText(/subject/i));
      expectReadableLightControl(screen.getByLabelText(/message/i));
    });

    it('applies explicit readable light-surface classes to ContactZoePage controls', () => {
      render(<ContactZoePage />);
      expectReadableLightControl(screen.getByLabelText(/name/i));
      expectReadableLightControl(screen.getByLabelText(/email/i));
      expectReadableLightControl(screen.getByLabelText(/subject/i));
      expectReadableLightControl(screen.getByLabelText(/message/i));
    });

    it('applies explicit readable light-surface classes to VenueHirePage controls', () => {
      render(<VenueHirePage />);
      expectReadableLightControl(screen.getByLabelText(/full name/i));
      expectReadableLightControl(screen.getByLabelText(/organization/i));
      expectReadableLightControl(screen.getByLabelText(/email address/i));
      expectReadableLightControl(screen.getByLabelText(/mobile number/i));
      expectReadableLightControl(screen.getByLabelText(/which spaces/i));
      expectReadableLightControl(screen.getByLabelText(/preferred dates/i));
      expectReadableLightControl(screen.getByLabelText(/preferred times/i));
      expectReadableLightControl(screen.getByLabelText(/tell us about your event/i));
    });

    it('applies explicit readable light-surface classes to SubscribePage email control', () => {
      render(<SubscribePage />);
      expectReadableLightControl(screen.getByLabelText(/email address/i));
    });

    it('applies explicit readable light-surface classes to MagazineSearchPage input', () => {
      render(<MagazineSearchPage />);
      expectReadableLightControl(
        screen.getByPlaceholderText(/search for articles, recipes, authors, or topics/i),
      );
    });

    it('preserves intentionally dark styling on the Footer newsletter input', () => {
      render(<RealFooter />);
      const footerEmail = screen.getByPlaceholderText(/enter your email/i);
      expect(footerEmail).toHaveClass('bg-neutral-800');
      expect(footerEmail).toHaveClass('text-white');
      expect(footerEmail).toHaveClass('placeholder-neutral-400');
      expect(footerEmail).not.toHaveClass('bg-white');
      expect(footerEmail).not.toHaveClass('text-gray-900');
    });
  });
});
