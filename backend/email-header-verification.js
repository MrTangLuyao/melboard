'use strict';

const crypto = require('node:crypto');
const dns = require('node:dns').promises;

const MAX_HEADER_LENGTH = 512 * 1024;
const REQUIRED_SIGNED_HEADERS = ['from', 'to', 'subject', 'date'];
const DEFAULT_NATURE_DKIM_DOMAINS = [
  'nature.com',
  'springernature.com',
  'springer.com',
  'macmillan.com',
  'macmillaneducation.com',
];
const DEFAULT_TRUSTED_ARC_DOMAINS = ['dkim.mimecast.com', 'microsoft.com'];

class EmailHeaderVerificationError extends Error {
  constructor(message, code = 'INVALID_HEADER') {
    super(message);
    this.name = 'EmailHeaderVerificationError';
    this.code = code;
  }
}

function normalizeRawMessage(value) {
  const raw = String(value || '');
  if (!raw.trim()) {
    throw new EmailHeaderVerificationError('请粘贴邮件信头。', 'EMPTY_HEADER');
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_HEADER_LENGTH) {
    throw new EmailHeaderVerificationError(
      '邮件原始信息过大，请只复制邮件信头部分。',
      'HEADER_TOO_LARGE',
    );
  }
  if (raw.includes('\0')) {
    throw new EmailHeaderVerificationError('邮件信头包含无效字符。');
  }
  const normalized = raw.replace(/\r\n|\r|\n/g, '\n').replace(/\n/g, '\r\n');
  return normalized.includes('\r\n\r\n') ? normalized : `${normalized}\r\n\r\n`;
}

function parseHeaders(rawMessage) {
  const separator = rawMessage.indexOf('\r\n\r\n');
  const headerBlock = separator >= 0 ? rawMessage.slice(0, separator) : rawMessage;
  const rows = headerBlock.split('\r\n');
  const headers = [];

  for (const row of rows) {
    if (/^[ \t]/.test(row)) {
      if (!headers.length) {
        throw new EmailHeaderVerificationError('邮件信头的换行格式无效。');
      }
      headers[headers.length - 1].raw += `\r\n${row}`;
      continue;
    }
    const colon = row.indexOf(':');
    if (colon <= 0) {
      throw new EmailHeaderVerificationError('请粘贴完整的邮件信头，而不是邮件正文。');
    }
    const casedName = row.slice(0, colon).trim();
    if (!/^[!-9;-~]+$/.test(casedName)) {
      throw new EmailHeaderVerificationError('邮件信头字段名称无效。');
    }
    headers.push({
      name: casedName.toLowerCase(),
      casedName,
      raw: row,
    });
  }

  return headers;
}

function headerValue(header) {
  const colon = header.raw.indexOf(':');
  return header.raw
    .slice(colon + 1)
    .replace(/\r\n[ \t]+/g, ' ')
    .trim();
}

function parseTagList(value) {
  const tags = new Map();
  for (const part of String(value || '').split(';')) {
    const equals = part.indexOf('=');
    if (equals < 1) continue;
    const key = part.slice(0, equals).trim().toLowerCase();
    const tagValue = part.slice(equals + 1).trim();
    if (tags.has(key)) {
      throw new EmailHeaderVerificationError(`DKIM 签名包含重复的 ${key} 字段。`);
    }
    tags.set(key, tagValue);
  }
  return tags;
}

function relaxedHeader(header, overrideRaw = null, includeLineBreak = true) {
  const raw = overrideRaw || header.raw;
  const colon = raw.indexOf(':');
  const name = raw.slice(0, colon).trim().toLowerCase();
  const value = raw
    .slice(colon + 1)
    .replace(/\r\n[ \t]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return `${name}:${value}${includeLineBreak ? '\r\n' : ''}`;
}

function withoutDkimSignatureValue(header) {
  const colon = header.raw.indexOf(':');
  const name = header.raw.slice(0, colon);
  const value = header.raw.slice(colon + 1);
  const emptied = value.replace(/(^|;)\s*b\s*=\s*[^;]*/i, (match, prefix) => {
    const spacing = match.match(/^((?:;)?\s*b\s*=\s*)/i);
    return `${prefix}${spacing ? spacing[1].replace(/^;/, '') : ' b='}`;
  });
  return `${name}:${emptied}`;
}

function selectedSignedHeaders(headers, names) {
  const available = headers.map((header, index) => ({ header, index, used: false }));
  const selected = [];
  for (const name of names) {
    let match = null;
    for (let index = available.length - 1; index >= 0; index -= 1) {
      if (!available[index].used && available[index].header.name === name) {
        match = available[index];
        break;
      }
    }
    if (match) {
      match.used = true;
      selected.push(match.header);
    }
  }
  return selected;
}

function validDnsName(value) {
  return (
    typeof value === 'string' &&
    value.length <= 253 &&
    value.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}

function validDkimSelector(value) {
  return (
    typeof value === 'string' &&
    value.length <= 253 &&
    value
      .split('.')
      .every((label) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label))
  );
}

function domainAllowed(domain, allowlist) {
  const candidate = String(domain || '').toLowerCase().replace(/\.$/, '');
  return allowlist.some(
    (allowed) => candidate === allowed || candidate.endsWith(`.${allowed}`),
  );
}

function parseEmailAddresses(value) {
  const matches = String(value || '').match(
    /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?/gi,
  );
  return [...new Set((matches || []).map((email) => email.toLowerCase()))];
}

function publicKeyFromRecord(record, algorithm) {
  const tags = parseTagList(record);
  const version = String(tags.get('v') || 'DKIM1').toUpperCase();
  const keyType = String(tags.get('k') || 'rsa').toLowerCase();
  const encoded = String(tags.get('p') || '').replace(/\s/g, '');
  if (version !== 'DKIM1' || !encoded) {
    throw new EmailHeaderVerificationError('Nature 的 DKIM 公钥无效或已撤销。', 'DKIM_KEY');
  }
  if (!/^[a-z0-9+/]+={0,2}$/i.test(encoded)) {
    throw new EmailHeaderVerificationError('Nature 的 DKIM 公钥格式无效。', 'DKIM_KEY');
  }

  const keyBytes = Buffer.from(encoded, 'base64');
  let key;
  if (algorithm === 'rsa-sha256' && keyType === 'rsa') {
    key = crypto.createPublicKey({ key: keyBytes, format: 'der', type: 'spki' });
    const modulusLength = key.asymmetricKeyDetails?.modulusLength || 0;
    if (modulusLength < 1024) {
      throw new EmailHeaderVerificationError('Nature 的 DKIM 公钥强度不足。', 'DKIM_KEY');
    }
    return key;
  }
  if (algorithm === 'ed25519-sha256' && keyType === 'ed25519' && keyBytes.length === 32) {
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    return crypto.createPublicKey({
      key: Buffer.concat([spkiPrefix, keyBytes]),
      format: 'der',
      type: 'spki',
    });
  }
  throw new EmailHeaderVerificationError('Nature 使用了暂不支持的 DKIM 公钥。', 'DKIM_KEY');
}

async function resolveDkimKey(name, resolveTxt = dns.resolveTxt) {
  const timeout = new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS timeout')), 5000);
    timer.unref?.();
  });
  let rows;
  try {
    rows = await Promise.race([resolveTxt(name), timeout]);
  } catch (error) {
    throw new EmailHeaderVerificationError(
      '暂时无法读取 Nature 的签名公钥，请稍后重试。',
      'DKIM_DNS',
    );
  }
  const records = rows
    .map((chunks) => chunks.join(''))
    .filter((record) => /(?:^|;)\s*(?:v\s*=\s*DKIM1|p\s*=)/i.test(record));
  if (records.length !== 1) {
    throw new EmailHeaderVerificationError('无法确认 Nature 的 DKIM 公钥。', 'DKIM_DNS');
  }
  return records[0];
}

function parseTrustedDomains(value) {
  const source = Array.isArray(value) ? value : String(value || '').split(',');
  const domains = source
    .map((item) => String(item).trim().toLowerCase().replace(/^@/, '').replace(/\.$/, ''))
    .filter(validDnsName);
  return domains.length ? [...new Set(domains)] : [...DEFAULT_NATURE_DKIM_DOMAINS];
}

function parseTrustedArcDomains(value) {
  const source = Array.isArray(value) ? value : String(value || '').split(',');
  const domains = source
    .map((item) => String(item).trim().toLowerCase().replace(/^@/, '').replace(/\.$/, ''))
    .filter(validDnsName);
  return domains.length ? [...new Set(domains)] : [...DEFAULT_TRUSTED_ARC_DOMAINS];
}

function arcInstance(header) {
  const match = headerValue(header).match(/(?:^|;)\s*i\s*=\s*(\d+)/i);
  const instance = Number(match?.[1]);
  return Number.isInteger(instance) && instance > 0 ? instance : 0;
}

function collectArcSets(headers) {
  const sets = new Map();
  for (const header of headers) {
    if (!['arc-authentication-results', 'arc-message-signature', 'arc-seal'].includes(header.name)) {
      continue;
    }
    const instance = arcInstance(header);
    if (!instance || instance > 50) {
      throw new EmailHeaderVerificationError('邮件的 ARC 验证链编号无效。', 'ARC_INVALID');
    }
    if (!sets.has(instance)) sets.set(instance, {});
    const set = sets.get(instance);
    if (set[header.name]) {
      throw new EmailHeaderVerificationError('邮件包含重复的 ARC 验证字段。', 'ARC_INVALID');
    }
    set[header.name] = header;
  }

  const ordered = [...sets.entries()].sort(([left], [right]) => left - right);
  for (let index = 0; index < ordered.length; index += 1) {
    const [instance, set] = ordered[index];
    if (instance !== index + 1) {
      throw new EmailHeaderVerificationError('邮件的 ARC 验证链不完整。', 'ARC_INVALID');
    }
    for (const required of ['arc-authentication-results', 'arc-message-signature', 'arc-seal']) {
      if (!set[required]) {
        throw new EmailHeaderVerificationError('邮件的 ARC 验证链不完整。', 'ARC_INVALID');
      }
    }
  }
  return ordered.map(([, set]) => set);
}

async function verifySignatureHeader(headers, signatureHeader, options) {
  const tags = parseTagList(headerValue(signatureHeader));
  const algorithm = String(tags.get('a') || '').toLowerCase();
  const canonicalization = String(tags.get('c') || 'relaxed/relaxed').toLowerCase();
  const signingDomain = String(tags.get('d') || '').toLowerCase().replace(/\.$/, '');
  const selector = String(tags.get('s') || '').toLowerCase();
  const signature = String(tags.get('b') || '').replace(/\s/g, '');
  const signedNames = String(tags.get('h') || '')
    .split(':')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);

  if (algorithm !== 'rsa-sha256') {
    throw new EmailHeaderVerificationError('邮件使用了不安全或不支持的签名算法。');
  }
  if (canonicalization.split('/')[0] !== 'relaxed') {
    throw new EmailHeaderVerificationError('该邮件签名格式不适合从网页粘贴验证。');
  }
  if (!validDnsName(signingDomain) || !validDkimSelector(selector)) {
    throw new EmailHeaderVerificationError('邮件签名字段无效。');
  }
  if (!domainAllowed(signingDomain, options.trustedDomains)) {
    throw new EmailHeaderVerificationError('邮件签名来自不受信任的服务。');
  }
  if (!signature || !/^[a-z0-9+/]+={0,2}$/i.test(signature)) {
    throw new EmailHeaderVerificationError('邮件签名不完整。');
  }
  for (const required of options.requiredHeaders) {
    if (!signedNames.includes(required)) {
      throw new EmailHeaderVerificationError(`邮件签名没有保护 ${required} 字段。`);
    }
    if (headers.filter((header) => header.name === required).length !== 1) {
      throw new EmailHeaderVerificationError(`邮件包含不明确的 ${required} 字段。`);
    }
  }

  const selected = selectedSignedHeaders(headers, signedNames);
  const canonicalized = Buffer.from(
    selected.map((header) => relaxedHeader(header)).join('') +
      relaxedHeader(signatureHeader, withoutDkimSignatureValue(signatureHeader), false),
    'utf8',
  );
  const keyRecord = await resolveDkimKey(
    `${selector}._domainkey.${signingDomain}`,
    options.resolveTxt,
  );
  const publicKey = publicKeyFromRecord(keyRecord, algorithm);
  if (!crypto.verify('RSA-SHA256', canonicalized, publicKey, Buffer.from(signature, 'base64'))) {
    throw new EmailHeaderVerificationError('邮件签名校验失败。', 'DKIM_INVALID');
  }
  return { selected, selector, signature, signedNames, signingDomain };
}

async function verifyArcSeals(sets, trustedDomains, resolveTxt) {
  for (let lastIndex = 0; lastIndex < sets.length; lastIndex += 1) {
    let canonicalized = '';
    for (let index = 0; index <= lastIndex; index += 1) {
      const set = sets[index];
      canonicalized += relaxedHeader(set['arc-authentication-results']);
      canonicalized += relaxedHeader(set['arc-message-signature']);
      canonicalized +=
        index < lastIndex
          ? relaxedHeader(set['arc-seal'])
          : relaxedHeader(set['arc-seal'], withoutDkimSignatureValue(set['arc-seal']), false);
    }

    const seal = sets[lastIndex]['arc-seal'];
    const tags = parseTagList(headerValue(seal));
    const algorithm = String(tags.get('a') || '').toLowerCase();
    const signingDomain = String(tags.get('d') || '').toLowerCase().replace(/\.$/, '');
    const selector = String(tags.get('s') || '').toLowerCase();
    const signature = String(tags.get('b') || '').replace(/\s/g, '');
    const chainValidation = String(tags.get('cv') || '').toLowerCase();
    if (
      algorithm !== 'rsa-sha256' ||
      !validDnsName(signingDomain) ||
      !validDkimSelector(selector) ||
      !domainAllowed(signingDomain, trustedDomains) ||
      (lastIndex === 0 ? chainValidation !== 'none' : chainValidation !== 'pass') ||
      !/^[a-z0-9+/]+={0,2}$/i.test(signature)
    ) {
      throw new EmailHeaderVerificationError('邮件的 ARC 验证链不受信任。', 'ARC_INVALID');
    }
    const keyRecord = await resolveDkimKey(
      `${selector}._domainkey.${signingDomain}`,
      resolveTxt,
    );
    const publicKey = publicKeyFromRecord(keyRecord, algorithm);
    if (
      !crypto.verify(
        'RSA-SHA256',
        Buffer.from(canonicalized, 'utf8'),
        publicKey,
        Buffer.from(signature, 'base64'),
      )
    ) {
      throw new EmailHeaderVerificationError('邮件的 ARC 验证链校验失败。', 'ARC_INVALID');
    }
  }
}

async function verifyTrustedArcHeader(headers, options) {
  const sets = collectArcSets(headers);
  if (!sets.length) {
    throw new EmailHeaderVerificationError('没有找到可信的邮件转发签名。', 'ARC_MISSING');
  }
  const trustedArcDomains = parseTrustedArcDomains(options.trustedArcDomains);
  await verifyArcSeals(sets, trustedArcDomains, options.resolveTxt);

  for (const set of sets) {
    const authentication = headerValue(set['arc-authentication-results']);
    const authenticatedDomain = String(
      authentication.match(/\bdkim\s*=\s*pass\b[^;]*\bheader\.d\s*=\s*([^;\s]+)/i)?.[1] || '',
    )
      .toLowerCase()
      .replace(/\.$/, '');
    if (!domainAllowed(authenticatedDomain, options.trustedNatureDomains)) continue;

    const sealTags = parseTagList(headerValue(set['arc-seal']));
    const verified = await verifySignatureHeader(headers, set['arc-message-signature'], {
      requiredHeaders: ['from', 'to', 'subject', 'date', 'message-id'],
      resolveTxt: options.resolveTxt,
      trustedDomains: trustedArcDomains,
    });
    const sealDomain = String(sealTags.get('d') || '').toLowerCase().replace(/\.$/, '');
    if (verified.signingDomain !== sealDomain) continue;

    const signedByName = new Map(verified.selected.map((header) => [header.name, header]));
    const recipients = parseEmailAddresses(headerValue(signedByName.get('to')));
    if (recipients.length !== 1 || !options.validEmail?.(recipients[0])) {
      throw new EmailHeaderVerificationError('信头中的收件地址不是允许注册的教育邮箱。');
    }
    const messageDate = Date.parse(headerValue(signedByName.get('date')));
    const messageTime = Math.floor(messageDate / 1000);
    if (
      !Number.isFinite(messageDate) ||
      messageTime > options.currentTime + 10 * 60 ||
      options.currentTime - messageTime > options.maxAgeSeconds
    ) {
      throw new EmailHeaderVerificationError(
        `请使用最近 ${Math.round(options.maxAgeSeconds / 3600)} 小时内收到的 Nature 邮件。`,
        'HEADER_EXPIRED',
      );
    }
    return {
      email: recipients[0],
      fingerprint: crypto
        .createHash('sha256')
        .update(`arc\0${verified.signingDomain}\0${verified.selector}\0${verified.signature}`)
        .digest('hex'),
      signingDomain: authenticatedDomain,
      messageTime,
    };
  }
  throw new EmailHeaderVerificationError('可信邮件链没有确认 Nature 的签名。', 'ARC_INVALID');
}

async function verifyEducationEmailHeader(rawValue, options = {}) {
  const rawMessage = normalizeRawMessage(rawValue);
  const headers = parseHeaders(rawMessage);
  const signatures = headers.filter((header) => header.name === 'dkim-signature');

  const trustedDomains = parseTrustedDomains(options.trustedSigningDomains);
  const configuredMaxAge = Number(options.maxAgeSeconds || 48 * 60 * 60);
  const maxAgeSeconds = Number.isFinite(configuredMaxAge)
    ? Math.max(300, configuredMaxAge)
    : 48 * 60 * 60;
  const currentTime = Number(options.now || Math.floor(Date.now() / 1000));
  let lastError = null;

  for (const signatureHeader of signatures) {
    try {
      const tags = parseTagList(headerValue(signatureHeader));
      const algorithm = String(tags.get('a') || '').toLowerCase();
      const canonicalization = String(tags.get('c') || 'simple/simple').toLowerCase();
      const signingDomain = String(tags.get('d') || '').toLowerCase().replace(/\.$/, '');
      const selector = String(tags.get('s') || '').toLowerCase();
      const signature = String(tags.get('b') || '').replace(/\s/g, '');
      const signedNames = String(tags.get('h') || '')
        .split(':')
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean);

      if (!['rsa-sha256', 'ed25519-sha256'].includes(algorithm)) {
        throw new EmailHeaderVerificationError('Nature 邮件使用了不安全或不支持的签名算法。');
      }
      if (canonicalization.split('/')[0] !== 'relaxed') {
        throw new EmailHeaderVerificationError('该邮件签名格式不适合从网页粘贴验证。');
      }
      if (!validDnsName(signingDomain) || !validDkimSelector(selector)) {
        throw new EmailHeaderVerificationError('Nature 邮件的 DKIM 签名字段无效。');
      }
      if (!domainAllowed(signingDomain, trustedDomains)) {
        throw new EmailHeaderVerificationError('这不是由 Nature 或 Springer Nature 签名的邮件。');
      }
      if (!signature || !/^[a-z0-9+/]+={0,2}$/i.test(signature)) {
        throw new EmailHeaderVerificationError('Nature 邮件的 DKIM 签名不完整。');
      }
      for (const required of REQUIRED_SIGNED_HEADERS) {
        if (!signedNames.includes(required)) {
          throw new EmailHeaderVerificationError(`Nature 的签名没有保护 ${required} 字段。`);
        }
        if (headers.filter((header) => header.name === required).length !== 1) {
          throw new EmailHeaderVerificationError(`邮件包含不明确的 ${required} 字段。`);
        }
      }

      const selected = selectedSignedHeaders(headers, signedNames);
      const canonicalized = Buffer.from(
        selected.map((header) => relaxedHeader(header)).join('') +
          relaxedHeader(
            signatureHeader,
            withoutDkimSignatureValue(signatureHeader),
            false,
          ),
        'utf8',
      );
      const dnsName = `${selector}._domainkey.${signingDomain}`;
      const keyRecord = await resolveDkimKey(dnsName, options.resolveTxt);
      const publicKey = publicKeyFromRecord(keyRecord, algorithm);
      const signatureBytes = Buffer.from(signature, 'base64');
      const verified =
        algorithm === 'rsa-sha256'
          ? crypto.verify('RSA-SHA256', canonicalized, publicKey, signatureBytes)
          : crypto.verify(
              null,
              crypto.createHash('sha256').update(canonicalized).digest(),
              publicKey,
              signatureBytes,
            );
      if (!verified) {
        throw new EmailHeaderVerificationError(
          '邮件签名校验失败，请重新复制完整信头。',
          'DKIM_INVALID',
        );
      }

      const signedByName = new Map(selected.map((header) => [header.name, header]));
      const recipients = parseEmailAddresses(headerValue(signedByName.get('to')));
      if (recipients.length !== 1) {
        throw new EmailHeaderVerificationError('邮件必须只包含一个明确的教育邮箱收件人。');
      }
      const email = recipients[0];
      if (!options.validEmail || !options.validEmail(email)) {
        throw new EmailHeaderVerificationError('信头中的收件地址不是允许注册的教育邮箱。');
      }

      const messageDate = Date.parse(headerValue(signedByName.get('date')));
      if (!Number.isFinite(messageDate)) {
        throw new EmailHeaderVerificationError('无法读取 Nature 邮件的发送时间。');
      }
      const messageTime = Math.floor(messageDate / 1000);
      if (messageTime > currentTime + 10 * 60 || currentTime - messageTime > maxAgeSeconds) {
        throw new EmailHeaderVerificationError(
          `请使用最近 ${Math.round(maxAgeSeconds / 3600)} 小时内收到的 Nature 邮件。`,
          'HEADER_EXPIRED',
        );
      }

      const fingerprint = crypto
        .createHash('sha256')
        .update(`${signingDomain}\0${selector}\0${signature}`)
        .digest('hex');
      return {
        email,
        fingerprint,
        signingDomain,
        messageTime,
      };
    } catch (error) {
      lastError = error;
    }
  }

  try {
    return await verifyTrustedArcHeader(headers, {
      currentTime,
      maxAgeSeconds,
      resolveTxt: options.resolveTxt,
      trustedArcDomains: options.trustedArcDomains,
      trustedNatureDomains: trustedDomains,
      validEmail: options.validEmail,
    });
  } catch (arcError) {
    if (lastError instanceof EmailHeaderVerificationError) throw lastError;
    if (!signatures.length && arcError?.code === 'ARC_MISSING') {
      throw new EmailHeaderVerificationError(
        '没有找到 DKIM 或 ARC 签名。请从“查看邮件详细信息”复制完整内容。',
        'DKIM_MISSING',
      );
    }
    if (arcError instanceof EmailHeaderVerificationError) throw arcError;
    throw new EmailHeaderVerificationError('无法验证这封 Nature 邮件。');
  }
}

module.exports = {
  DEFAULT_NATURE_DKIM_DOMAINS,
  DEFAULT_TRUSTED_ARC_DOMAINS,
  EmailHeaderVerificationError,
  parseTrustedDomains,
  verifyEducationEmailHeader,
};
