import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export function createMailer(config) {
  const transport = nodemailer.createTransport({
    host: config.smtpHost, port: config.smtpPort, secure: config.smtpSecure,
    requireTLS: !config.smtpSecure,
    auth: { user: config.smtpUser, pass: config.smtpPass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true
  });
  return {
    verify: () => transport.verify(),
    send: async (email, code) => {
      const result = await transport.sendMail({
        from: config.smtpFrom, to: { address: email, name: '' },
        envelope: { from: config.smtpFrom, to: [email] },
        subject: 'Verify your BranchForge email',
        text: `Your BranchForge verification code is ${code}. It expires in 10 minutes. Enter it only in BranchForge. If you did not request this, ignore this email.`
      });
      if (!result.accepted?.length) throw new Error('Delivery rejected');
    }
  };
}

export function codeDigest(config, userId, code) {
  return crypto.createHmac('sha256', config.jwtRefreshSecret)
    .update(`verify-email:${userId}:${code}`).digest('hex');
}

export function validateMail(config) {
  if (!config.smtpHost || !config.smtpUser || !config.smtpPass ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(config.smtpFrom || '')) {
    throw new Error('Set SMTP_HOST, SMTP_USER, SMTP_PASS and a valid SMTP_FROM address.');
  }
  if (config.jwtRefreshSecret.length < 32 || config.jwtAccessSecret.length < 32 ||
      config.jwtRefreshSecret === config.jwtAccessSecret ||
      [config.jwtRefreshSecret, config.jwtAccessSecret].some(key => key.startsWith('dev-branchforge-'))) {
    throw new Error('Generate two independent JWT secrets with npm run setup:local.');
  }
}
