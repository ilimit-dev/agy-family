// One exchange on a private Node fork IPC descriptor. The machine host supplies
// an already-authorized child handle; neither side listens on a public endpoint.
import { once } from 'node:events';

async function post(board, path, token, fields) {
  // All three endpoints live under the configured deployment, including reverse-proxy mounts.
  const url = new URL(board);
  url.pathname = url.pathname.replace(/\/$/, '') + path;
  url.search = '';
  url.hash = '';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Profile association requires HTTPS or loopback.');
  }
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ updateProtocol: 1, ...fields }),
  });
  if (!response.ok) throw new Error('Profile association rejected (HTTP ' + response.status + ').');
  return response.json();
}

async function exchange(channel, outgoing) {
  if (!channel.connected) throw new Error('Private profile IPC is unavailable.');
  const closed = new AbortController();
  const disconnect = () => closed.abort();
  channel.once('disconnect', disconnect);
  try {
    const message = once(channel, 'message', { signal: AbortSignal.any([closed.signal, AbortSignal.timeout(60000)]) });
    if (outgoing) channel.send(outgoing, (err) => { if (err) closed.abort(err); });
    return (await message)[0];
  } finally {
    channel.off('disconnect', disconnect);
  }
}

// Machine side. The peer can submit only a challenge, never a board URL or request path.
export async function answerProfileChallenge(child, { board, credential }) {
  const message = await exchange(child);
  try {
    if (typeof message?.challenge !== 'string' || !/^profile_[a-f0-9]{48}$/.test(message.challenge)) {
      throw new Error('Invalid profile challenge.');
    }
    const { proof } = await post(board, '/api/client/machines/profile-proof', credential, { challenge: message.challenge });
    await new Promise((resolve, reject) => child.send({ proof }, (err) => err ? reject(err) : resolve()));
  } catch (err) {
    if (child.connected) child.disconnect();
    throw err;
  }
}

// User side. Authenticate to the board, obtain local machine proof, then redeem
// it with the member credential. The inherited channel carries only challenge/proof.
export async function associateProfile({ board, memberToken, machineId, epoch, profileId, memberDeviceId }) {
  const { challenge } = await post(board, '/api/client/profiles/challenge', memberToken, { machineId, epoch, profileId, memberDeviceId });
  const answer = await exchange(process, { challenge });
  if (typeof answer?.proof !== 'string' || !/^assoc_[a-f0-9]{48}$/.test(answer.proof)) throw new Error('Invalid machine proof.');
  return post(board, '/api/client/profiles/associate', memberToken, { proof: answer.proof });
}
