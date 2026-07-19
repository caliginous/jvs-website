export const NEWSLETTER_AUDIENCE_ID = '77ab04b46d';
export const EVENTS_AUDIENCE_ID = '425c97ec23';

export interface MailchimpSubscriptionResult {
  success: boolean;
  alreadySubscribed: boolean;
  error?: string;
}

export async function subscribeToMailchimpList(options: {
  email: string;
  listId: string;
  listName: string;
  source: string;
  tags: string[];
}): Promise<MailchimpSubscriptionResult> {
  const apiKey = (process.env.MAILCHIMP_API_KEY || '').trim();
  const serverPrefix = (process.env.MAILCHIMP_SERVER_PREFIX || 'us4').trim();

  if (!apiKey) {
    console.error(`Mailchimp API key missing; unable to subscribe to ${options.listName}`);
    return { success: false, alreadySubscribed: false, error: 'Mailchimp is not configured' };
  }

  try {
    const response = await fetch(
      `https://${serverPrefix}.api.mailchimp.com/3.0/lists/${options.listId}/members`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`anystring:${apiKey}`)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email_address: options.email,
          status: 'pending',
          tags: options.tags,
          merge_fields: { SOURCE: options.source },
        }),
      },
    );

    const responseData = await response.json().catch(() => ({}));

    if (response.ok) {
      return { success: true, alreadySubscribed: false };
    }

    if (response.status === 400 && responseData.title === 'Member Exists') {
      return { success: true, alreadySubscribed: true };
    }

    console.error(`Mailchimp ${options.listName} subscription failed:`, responseData);
    return {
      success: false,
      alreadySubscribed: false,
      error: responseData.detail || 'Unknown Mailchimp error',
    };
  } catch (error) {
    console.error(`Mailchimp ${options.listName} request failed:`, error);
    return {
      success: false,
      alreadySubscribed: false,
      error: error instanceof Error ? error.message : 'Unknown Mailchimp error',
    };
  }
}
