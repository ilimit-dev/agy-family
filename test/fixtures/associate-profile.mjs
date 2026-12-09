import { associateProfile } from '../../packages/cli/src/profile-association.mjs';

const result = await associateProfile(JSON.parse(process.env.TEST_PROFILE));
if (!result.associated) throw new Error('Profile association failed.');
process.disconnect();
