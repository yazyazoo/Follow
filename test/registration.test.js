const assert = require('node:assert/strict');
const test = require('node:test');

const {normalizeRegistration} = require('../src/api/registration');
const {registrationPayload: payload} = require('./fixtures');

test('normalizes the exact schemaVersion 1 registration contract', () => {
  const normalized = normalizeRegistration(payload());
  assert.equal(normalized.rootWorkflowId, '8247698');
  assert.equal(normalized.workflowId, '8247698');
  assert.deepEqual(normalized.registration.submittedEpisodes, [1, 2]);
  assert.equal(normalized.registration.versions[0].deliveryPath.type, 'direct');
});

test('rejects unsupported codecs, delivery types and credential-bearing URLs', () => {
  for (const body of [
    {...payload(), versions: [{...payload().versions[0], videoCodec: 'AV1'}]},
    {...payload(), versions: [{...payload().versions[0], deliveryPath: {
      ...payload().versions[0].deliveryPath, type: 'filecrypt'}}]},
    {...payload(), rarLinks: ['https://user:secret@filestore.me/private.rar']}
  ]) assert.throws(() => normalizeRegistration(body), {code: 'invalid_registration'});
});

