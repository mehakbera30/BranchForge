import nodemailer from 'nodemailer';

export async function sendCode({host, port, secure, user, pass, from}, to, code) {
  const transport = nodemailer.createTransport({
    host, port, secure, requireTLS: !secure, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
  });
  await transport.sendMail({
    from, to: { address: to }, subject: 'Verify your BranchForge account',
    text: 'Your BranchForge verification code is ' + code +
      '. It expires in 10 minutes. If you did not register, ignore this email.'
  });
}
