import { isAcceptedEnquiryResponse } from '../enquiryOutcome'
import {
  NEWSLETTER_ACCEPTED_MESSAGE,
  NEWSLETTER_FAILURE_MESSAGE,
  NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE,
  NEWSLETTER_UNCERTAIN_MESSAGE,
  NEWSLETTER_VERIFICATION_FAILURE_MESSAGE,
  parseNewsletterApiResponse,
} from '../newsletterOutcome'

describe('isAcceptedEnquiryResponse (P009-07A)', () => {
  it.each([
    { name: 'standard route response', status: 200, body: { ok: true, outcome: 'accepted', message: 'Message sent successfully' } },
    { name: 'explicit valid optional flags', status: 200, body: { ok: true, outcome: 'accepted', success: true, uncertain: false } },
  ])('accepts valid response: $name', ({ status, body }) => {
    expect(isAcceptedEnquiryResponse(status, body)).toBe(true)
  })

  it.each([
    { name: 'non-200 status', status: 201, body: { ok: true, outcome: 'accepted' } },
    { name: 'outcome rejected', status: 200, body: { ok: true, outcome: 'rejected' } },
    { name: 'success false', status: 200, body: { ok: true, outcome: 'accepted', success: false } },
    { name: 'success string false', status: 200, body: { ok: true, outcome: 'accepted', success: 'false' } },
    { name: 'success numeric 1', status: 200, body: { ok: true, outcome: 'accepted', success: 1 } },
    { name: 'success null', status: 200, body: { ok: true, outcome: 'accepted', success: null } },
    { name: 'uncertain true', status: 200, body: { ok: true, outcome: 'accepted', uncertain: true } },
    { name: 'uncertain string true', status: 200, body: { ok: true, outcome: 'accepted', uncertain: 'true' } },
    { name: 'uncertain string false', status: 200, body: { ok: true, outcome: 'accepted', uncertain: 'false' } },
    { name: 'uncertain numeric 0', status: 200, body: { ok: true, outcome: 'accepted', uncertain: 0 } },
    { name: 'uncertain null', status: 200, body: { ok: true, outcome: 'accepted', uncertain: null } },
    { name: 'ok string true', status: 200, body: { ok: 'true', outcome: 'accepted' } },
    { name: 'contradictory error field', status: 200, body: { ok: true, outcome: 'accepted', error: 'boom' } },
    { name: 'non-empty errors array', status: 200, body: { ok: true, outcome: 'accepted', errors: ['err'] } },
    { name: 'array body', status: 200, body: [{ ok: true, outcome: 'accepted' }] },
  ])('rejects invalid or contradictory response: $name', ({ status, body }) => {
    expect(isAcceptedEnquiryResponse(status, body)).toBe(false)
  })
})

describe('parseNewsletterApiResponse (P009-07B)', () => {
  const both = ['newsletter', 'events'] as const

  it('accepts valid accepted, partial, uncertain, and pre-provider responses including omitted optional fields', () => {
    expect(
      parseNewsletterApiResponse(
        {
          outcome: 'accepted',
          phase: 'provider',
          acceptedAudiences: ['newsletter', 'events'],
          failedAudiences: [],
          uncertainAudiences: [],
          uncertain: false,
          success: true,
          ok: true,
        },
        200,
        [...both],
      ),
    ).toMatchObject({
      outcome: 'accepted',
      uncertain: false,
      message: NEWSLETTER_ACCEPTED_MESSAGE,
    })

    // Compatible when optional fields (phase, uncertain, uncertainAudiences) are omitted.
    expect(
      parseNewsletterApiResponse(
        {
          outcome: 'accepted',
          acceptedAudiences: ['newsletter'],
          failedAudiences: [],
        },
        200,
        ['newsletter'],
      ),
    ).toMatchObject({ outcome: 'accepted', uncertain: false, message: NEWSLETTER_ACCEPTED_MESSAGE })

    // Confirmed partial rejection.
    expect(
      parseNewsletterApiResponse(
        {
          outcome: 'partial',
          phase: 'provider',
          acceptedAudiences: ['newsletter'],
          failedAudiences: ['events'],
          uncertainAudiences: [],
          uncertain: false,
        },
        207,
        [...both],
      ),
    ).toMatchObject({
      outcome: 'partial',
      acceptedAudiences: ['newsletter'],
      failedAudiences: ['events'],
      uncertainAudiences: [],
      uncertain: false,
    })

    // Partial uncertain with agreeing flag and list.
    expect(
      parseNewsletterApiResponse(
        {
          outcome: 'partial',
          phase: 'provider',
          acceptedAudiences: ['newsletter'],
          failedAudiences: ['events'],
          uncertainAudiences: ['events'],
          uncertain: true,
        },
        207,
        [...both],
      ),
    ).toMatchObject({
      outcome: 'partial',
      uncertain: true,
      message: NEWSLETTER_PARTIAL_UNCERTAIN_MESSAGE,
    })

    // Pre-provider verification failure does not advise checking inbox.
    expect(
      parseNewsletterApiResponse(
        { outcome: 'unavailable', phase: 'verification', acceptedAudiences: [], failedAudiences: [], uncertain: false },
        503,
        [...both],
      ),
    ).toMatchObject({ outcome: 'unavailable', uncertain: false, message: NEWSLETTER_VERIFICATION_FAILURE_MESSAGE })

    // Provider-dispatched total uncertainty advises checking inbox.
    expect(
      parseNewsletterApiResponse(
        { outcome: 'unavailable', phase: 'provider', acceptedAudiences: [], failedAudiences: ['newsletter'], uncertain: true },
        503,
        ['newsletter'],
      ),
    ).toMatchObject({ outcome: 'unavailable', uncertain: true, message: NEWSLETTER_UNCERTAIN_MESSAGE })

    // Pre-provider config failure returns general failure copy.
    expect(
      parseNewsletterApiResponse(
        { outcome: 'misconfigured', phase: 'config', acceptedAudiences: [], failedAudiences: [], uncertain: false },
        503,
        ['newsletter'],
      ),
    ).toMatchObject({ outcome: 'misconfigured', uncertain: false, message: NEWSLETTER_FAILURE_MESSAGE })
  })

  it.each([
    {
      name: 'Case A: accepted with ok=false',
      status: 200,
      body: {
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
      name: 'accepted with success="true"',
      status: 200,
      body: {
        outcome: 'accepted',
        acceptedAudiences: ['newsletter', 'events'],
        failedAudiences: [],
        success: 'true',
      },
    },
    {
      name: 'Case B: accepted with phase=verification',
      status: 200,
      body: {
        outcome: 'accepted',
        phase: 'verification',
        acceptedAudiences: ['newsletter', 'events'],
        failedAudiences: [],
        uncertainAudiences: [],
        uncertain: false,
      },
    },
    {
      name: 'accepted with phase=config',
      status: 200,
      body: {
        outcome: 'accepted',
        phase: 'config',
        acceptedAudiences: ['newsletter', 'events'],
        failedAudiences: [],
      },
    },
    {
      name: 'Case C: accepted with uncertain="true"',
      status: 200,
      body: {
        outcome: 'accepted',
        phase: 'provider',
        acceptedAudiences: ['newsletter', 'events'],
        failedAudiences: [],
        uncertainAudiences: [],
        uncertain: 'true',
      },
    },
    {
      name: 'accepted with uncertain=0',
      status: 200,
      body: {
        outcome: 'accepted',
        acceptedAudiences: ['newsletter', 'events'],
        failedAudiences: [],
        uncertain: 0,
      },
    },
    {
      name: 'Case D: partial with phase=config',
      status: 207,
      body: {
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
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        uncertainAudiences: ['events'],
        uncertain: false,
      },
    },
    {
      name: 'partial with uncertain=true and uncertainAudiences=[]',
      status: 207,
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        uncertainAudiences: [],
        uncertain: true,
      },
    },
    {
      name: 'partial with malformed uncertain="false"',
      status: 207,
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        uncertain: 'false',
      },
    },
    {
      name: 'partial with contradictory success=true',
      status: 207,
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        success: true,
      },
    },
    {
      name: 'partial with contradictory ok=true',
      status: 207,
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        ok: true,
      },
    },
    {
      name: 'partial with uncertainAudiences referencing accepted audience',
      status: 207,
      body: {
        outcome: 'partial',
        phase: 'provider',
        acceptedAudiences: ['newsletter'],
        failedAudiences: ['events'],
        uncertainAudiences: ['newsletter'],
        uncertain: true,
      },
    },
    {
      name: 'non-success with malformed uncertain="true"',
      status: 503,
      body: {
        outcome: 'unavailable',
        phase: 'provider',
        acceptedAudiences: [],
        failedAudiences: ['newsletter'],
        uncertain: 'true',
      },
    },
  ])('returns null for inconsistent response: $name', ({ status, body }) => {
    expect(parseNewsletterApiResponse(body, status, [...both])).toBeNull()
  })
})
