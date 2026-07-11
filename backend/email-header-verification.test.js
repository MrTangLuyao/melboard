'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

const {
  EmailHeaderVerificationError,
  verifyEducationEmailHeader,
} = require('./email-header-verification');

const keyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKeyRecord = `v=DKIM1; k=rsa; p=${keyPair.publicKey
  .export({ format: 'der', type: 'spki' })
  .toString('base64')}`;
const now = Math.floor(Date.now() / 1000);

function relaxed(raw, includeLineBreak = true) {
  const colon = raw.indexOf(':');
  return `${raw.slice(0, colon).trim().toLowerCase()}:${raw
    .slice(colon + 1)
    .replace(/\r\n[ \t]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()}${includeLineBreak ? '\r\n' : ''}`;
}

function signedNatureHeader(overrides = {}) {
  const rows = {
    from: 'From: Springer Nature <do_not_reply@springernature.com>',
    to: 'To: student@student.unimelb.edu.au',
    subject: 'Subject: Reset your Springer Nature password',
    date: `Date: ${new Date((overrides.messageTime || now) * 1000).toUTCString()}`,
  };
  const signingDomain = overrides.signingDomain || 'springernature.com';
  const signedHeaders = overrides.signedHeaders || ['from', 'to', 'subject', 'date'];
  const unsignedDkim =
    `DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; ` +
    `d=${signingDomain}; s=test; h=${signedHeaders.join(':')}; ` +
    'bh=not-required-for-header-proof; b=';
  const canonicalized = Buffer.from(
    signedHeaders
      .map((name) => (rows[name] ? relaxed(rows[name]) : ''))
      .join('') + relaxed(unsignedDkim, false),
  );
  const signature = crypto.sign('RSA-SHA256', canonicalized, keyPair.privateKey).toString('base64');
  return `${unsignedDkim}${signature}\r\n${Object.values(rows).join('\r\n')}\r\n\r\n`;
}

function signedArcNatureHeader() {
  const rows = {
    from: 'From: Springer Nature <do_not_reply@springernature.com>',
    to: 'To: student@student.unimelb.edu.au',
    subject: 'Subject: Reset your Springer Nature password',
    date: `Date: ${new Date(now * 1000).toUTCString()}`,
    'message-id': 'Message-ID: <nature-reset@example.test>',
    'content-type': 'Content-Type: text/plain; charset=utf-8',
    'mime-version': 'MIME-Version: 1.0',
    'dkim-signature':
      'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; ' +
      'd=springernature.com; s=test; h=from:to:subject:date; bh=test; b=AAAA',
  };
  const signedNames = [
    'from',
    'to',
    'subject',
    'date',
    'message-id',
    'content-type',
    'mime-version',
    'dkim-signature',
  ];
  const unsignedAms =
    'ARC-Message-Signature: i=1; a=rsa-sha256; c=relaxed/relaxed; ' +
    `d=dkim.mimecast.com; s=test; h=${signedNames.join(':')}; bh=test; b=`;
  const amsSignature = crypto
    .sign(
      'RSA-SHA256',
      Buffer.from(
        signedNames.map((name) => relaxed(rows[name])).join('') +
          relaxed(unsignedAms, false),
      ),
      keyPair.privateKey,
    )
    .toString('base64');
  const ams = `${unsignedAms}${amsSignature}`;
  const aar =
    'ARC-Authentication-Results: i=1; relay.example; ' +
    'dkim=pass header.d=springernature.com; spf=pass';
  const unsignedSeal =
    'ARC-Seal: i=1; a=rsa-sha256; cv=none; d=dkim.mimecast.com; s=test; b=';
  const sealSignature = crypto
    .sign(
      'RSA-SHA256',
      Buffer.from(relaxed(aar) + relaxed(ams) + relaxed(unsignedSeal, false)),
      keyPair.privateKey,
    )
    .toString('base64');
  return [
    `${unsignedSeal}${sealSignature}`,
    ams,
    aar,
    rows['dkim-signature'],
    rows.from,
    rows.to,
    rows.subject,
    rows.date,
    rows['message-id'],
    rows['content-type'],
    rows['mime-version'],
    '',
    '',
  ].join('\r\n');
}

const options = {
  now,
  validEmail: (email) => email.endsWith('@student.unimelb.edu.au'),
  trustedSigningDomains: ['springernature.com'],
  resolveTxt: async () => [[publicKeyRecord]],
};

test('verifies a recent Nature DKIM header and extracts the signed recipient', async () => {
  const result = await verifyEducationEmailHeader(signedNatureHeader(), options);
  assert.equal(result.email, 'student@student.unimelb.edu.au');
  assert.equal(result.signingDomain, 'springernature.com');
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
});

test('verifies an absent header occurrence protected by the DKIM h tag', async () => {
  const result = await verifyEducationEmailHeader(
    signedNatureHeader({
      signedHeaders: ['from', 'to', 'subject', 'date', 'content-transfer-encoding'],
    }),
    options,
  );
  assert.equal(result.email, 'student@student.unimelb.edu.au');
});

test('uses a trusted ARC chain when Outlook received a broken Nature DKIM signature', async () => {
  const result = await verifyEducationEmailHeader(signedArcNatureHeader(), {
    ...options,
    trustedArcDomains: ['dkim.mimecast.com'],
  });
  assert.equal(result.email, 'student@student.unimelb.edu.au');
  assert.equal(result.signingDomain, 'springernature.com');
});

test('rejects a recipient changed after Nature signed the header', async () => {
  const tampered = signedNatureHeader().replace(
    'student@student.unimelb.edu.au',
    'other@student.unimelb.edu.au',
  );
  await assert.rejects(
    verifyEducationEmailHeader(tampered, options),
    (error) => error instanceof EmailHeaderVerificationError && error.code === 'DKIM_INVALID',
  );
});

test('rejects a valid signature from a domain outside the Nature allowlist', async () => {
  await assert.rejects(
    verifyEducationEmailHeader(signedNatureHeader({ signingDomain: 'example.com' }), options),
    /不是由 Nature 或 Springer Nature 签名/,
  );
});

test('rejects an old Nature message', async () => {
  await assert.rejects(
    verifyEducationEmailHeader(signedNatureHeader({ messageTime: now - 72 * 60 * 60 }), options),
    (error) => error instanceof EmailHeaderVerificationError && error.code === 'HEADER_EXPIRED',
  );
});
