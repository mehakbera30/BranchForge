import { loadApiConfig, validateApiConfig } from '../apps/api/src/config/env.js';
import { createMailer, validateMail } from '../apps/api/src/services/emailVerification.js';
process.loadEnvFile(process.argv[2] || '.env');
const config = validateApiConfig(loadApiConfig());
validateMail(config);
try {
  await createMailer(config).verify();
  console.log('SMTP connection and authentication passed. Register a test account to check delivery.');
} catch (err) {
  console.error('SMTP verification failed:', err.code || 'connection error', 'Check host, port, TLS mode and credentials.');
  process.exitCode = 1;
}
