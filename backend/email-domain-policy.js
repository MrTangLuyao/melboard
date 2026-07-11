'use strict';

function normalizeAllowedDomains(value) {
  const domains = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(
    domains
      .map((item) => String(item).trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean),
  )];
}

function domainAllowed(domain, allowedDomains) {
  const normalized = String(domain || '').trim().toLowerCase();
  return !!normalized && normalizeAllowedDomains(allowedDomains).some(
    (allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`),
  );
}

function validRegistrationEmail(email, additionalDomains = []) {
  const match = String(email || '')
    .trim()
    .toLowerCase()
    .match(/^[^\s@]+@([^\s@]+)$/);
  if (!match) return false;
  return domainAllowed(match[1], [
    'unimelb.edu.au',
    'melboard.org',
    ...normalizeAllowedDomains(additionalDomains),
  ]);
}

module.exports = {
  domainAllowed,
  normalizeAllowedDomains,
  validRegistrationEmail,
};
