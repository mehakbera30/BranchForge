import nodemailer from 'nodemailer';

export async function sendCode(config, to, code) {
  const {
    brevoApiKey,
    brevoSenderEmail,
    host,
    port,
    secure,
    user,
    pass,
    from
  } = config;

  const subject = 'Verify your BranchForge account';

  const text = `Your BranchForge verification code is ${code}.

This code expires in 10 minutes.

If you did not register, ignore this email.

Team BranchForge`;

  // Brevo HTTP API
  if (brevoApiKey || brevoSenderEmail) {
    if (!brevoApiKey || !brevoSenderEmail) {
      throw new Error('Incomplete Brevo configuration.');
    }

    let response;

    try {
      response = await fetch(
        'https://api.brevo.com/v3/smtp/email',
        {
          method: 'POST',

          headers: {
            'accept': 'application/json',
            'api-key': brevoApiKey,
            'content-type': 'application/json'
          },

          body: JSON.stringify({
            sender: {
              name: 'BranchForge',
              email: brevoSenderEmail
            },

            to: [
              {
                email: to
              }
            ],

            subject,
            textContent: text
          }),

          signal: AbortSignal.timeout(15000)
        }
      );
    } catch (error) {
      console.error('Brevo connection failed:', error.name);
      throw new Error('Email delivery failed.');
    }

    if (!response.ok) {
      const result = await response.json().catch(() => ({}));

      console.error('Brevo email rejected:', {
        status: response.status,
        code: typeof result?.code === 'string'
          ? result.code
          : 'unknown'
      });

      throw new Error('Email delivery failed.');
    }

    console.log('Verification email accepted by Brevo.');
    return;
  }

  // SMTP fallback for local development
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,

    auth: {
      user,
      pass
    },

    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000
  });

  try {
    await transport.sendMail({
      from,
      to: { address: to },
      subject,
      text
    });

    console.log('Verification email accepted by SMTP.');
  } catch (error) {
    console.error('SMTP delivery failed:', error.code);
    throw new Error('Email delivery failed.');
  }
}