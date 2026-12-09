import assert from 'node:assert/strict';
import { associateProfile } from '../../packages/cli/src/profile-association.mjs';

const profile = JSON.parse(process.env.TEST_PROFILE);
const paths = [];
if (process.env.TEST_EXPECTED_BASE) {
  globalThis.fetch = async (url, options) => {
    paths.push(String(url));
    assert.equal(options.headers.Authorization, 'Bearer ' + profile.memberToken);
    assert.equal(options.redirect, 'error');
    return Response.json(paths.length === 1 ? { challenge: 'profile_' + 'a'.repeat(48) } : { associated: true });
  };
}
const result = await associateProfile(profile);
if (process.env.TEST_EXPECTED_BASE) {
  assert.deepEqual(paths, ['profiles/challenge', 'profiles/associate'].map((path) => process.env.TEST_EXPECTED_BASE + '/api/client/' + path));
}
if (!result.associated) throw new Error('Profile association failed.');
process.disconnect();
