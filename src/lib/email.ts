interface EmailData {
  from: string;
  fromEmail: string;
  to: string;
  subject: string;
  text: string;
}

// Strict RFC 5322-ish email validation sufficient for header fields.
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

function stripCrLf(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function isValidEmail(value: string): boolean {
  if (typeof value !== 'string') return false;
  if (value.length > 254) return false;
  if (/[\r\n]/.test(value)) return false;
  return EMAIL_RE.test(value);
}

export async function sendEmailViaMailgun(emailData: EmailData, env?: any): Promise<{ success: boolean; message?: string; error?: string; messageId?: string }> {
  // Validate and sanitise header-bound fields — refuse CR/LF and malformed addresses
  // so user-supplied values (e.g. contact form `fromEmail`) can never inject headers.
  if (!isValidEmail(emailData.fromEmail) || !isValidEmail(emailData.to)) {
    return { success: false, error: 'Invalid email address' };
  }
  const safeFromName = stripCrLf(emailData.from || 'Contact Form').slice(0, 100);
  const safeSubject = stripCrLf(emailData.subject || '(no subject)').slice(0, 200);

  try {
    // Get Mailgun API key from KV store (Cloudflare Workers) or environment variable (development)
    let mailgunApiKey: string | null = null;
    
    if (env?.JVS_SECRETS) {
      // In Cloudflare Workers, get from KV store
      try {
        mailgunApiKey = await env.JVS_SECRETS.get('MAILGUN_API_KEY');
        console.log('Retrieved Mailgun API key from KV store');
      } catch (error) {
        console.error('Failed to retrieve Mailgun API key from KV store:', error);
      }
    } else {
      // Fallback to environment variable for development
      mailgunApiKey = process.env.MAILGUN_API_KEY || null;
      console.log('Using Mailgun API key from environment variable');
    }
    
    if (!mailgunApiKey) {
      console.error('MAILGUN_API_KEY not found in KV store or environment');
      return {
        success: false,
        error: 'Email service not configured - MAILGUN_API_KEY not found'
      };
    }

    console.log('Sending email via Mailgun EU region using direct HTTP...');
    
    // Create form data using Web API FormData (works in Edge Runtime). Always send
    // From as a fixed on-domain address; put the untrusted sender email in Reply-To.
    const configuredFrom = (process.env.MAILGUN_FROM_ADDRESS || 'noreply@jvs.org.uk').trim();
    const fromHeader = isValidEmail(configuredFrom)
      ? `${safeFromName} <${configuredFrom}>`
      : `JVS Website <noreply@jvs.org.uk>`;

    const formData = new FormData();
    formData.append('from', fromHeader);
    formData.append('to', emailData.to);
    formData.append('subject', safeSubject);
    formData.append('text', emailData.text);
    formData.append('h:Reply-To', emailData.fromEmail);

    // Make direct HTTP request to Mailgun API
    const response = await fetch('https://api.eu.mailgun.net/v3/jvs.org.uk/messages', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${btoa(`api:${mailgunApiKey}`)}`
      },
      body: formData
    });

    console.log('Mailgun API response status:', response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Mailgun API request failed:', response.status, errorText);
      return {
        success: false,
        error: `HTTP ${response.status}`
      };
    }

    const responseData = await response.json();
    console.log('Email sent successfully via Mailgun EU region:', responseData);
    
    return {
      success: true,
      message: 'Email sent successfully via EU Mailgun region',
      messageId: responseData.id
    };

  } catch (error) {
    console.error('Mailgun email sending failed:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred'
    };
  }
}