'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { validRegistrationEmail } = require('./email-domain-policy');

test('accepts Melbourne and Melboard mailboxes, including safe subdomains', () => {
  assert.equal(validRegistrationEmail('student@student.unimelb.edu.au'), true);
  assert.equal(validRegistrationEmail('admin@melboard.org'), true);
  assert.equal(validRegistrationEmail('louie@mail.melboard.org'), true);
});

test('does not confuse suffix lookalikes with approved domains', () => {
  assert.equal(validRegistrationEmail('user@evilmelboard.org'), false);
  assert.equal(validRegistrationEmail('user@melboard.org.example.com'), false);
  assert.equal(validRegistrationEmail('not-an-email'), false);
});

test('supports configured administrator domains and their subdomains', () => {
  assert.equal(validRegistrationEmail('admin@melboard.com', ['melboard.com']), true);
  assert.equal(validRegistrationEmail('admin@mail.melboard.com', ['melboard.com']), true);
});
