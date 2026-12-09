// Run as the service account under the same flock as the updater. Tickets arrive only on stdin.
import fs from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {config,endpoint,load,save,state} from './files.mjs';
const priv = state + '/private/';
const pending = priv + 'pairing.json';
const args = process.argv.slice(2);
if (args[0] === 'challenge') {
  const epoch = Number(args[1] ?? 1);
  if (!Number.isSafeInteger(epoch) || epoch < 1) throw Error('expected positive enrollment epoch');
  const old = fs.existsSync(priv+'enrollment.json') && load(priv+'enrollment.json');
  const machineId = old?.machineId ?? randomBytes(16).toString('hex');
  const proof = randomBytes(32).toString('hex');
  const board = load(config+'/machine.json').board;
  endpoint(board);
  save(pending,{machineId,epoch,proof,board});
  console.log(JSON.stringify({machineId,epoch,challenge:createHash('sha256').update(proof).digest('hex')}));
} else if (args[0] === 'redeem') {
  if (load(priv+'journal.json') || load(priv+'outbox.json')) throw Error('reconcile pending delivery before re-enrollment');
  const {controlFamilyId,ticket} = JSON.parse(fs.readFileSync(0));
  if (!/^[a-f0-9]{32}$/.test(controlFamilyId) || controlFamilyId !== args[1]) throw Error('expected independently confirmed family ID');
  const {machineId,epoch,proof,board} = load(pending);
  if (load(config+'/machine.json').board !== board) throw Error('board changed during enrollment');
  const response = await fetch(board.replace(/\/?$/,'/')+'api/client/machines/enroll',{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{'content-type':'application/json'},body:JSON.stringify({updateProtocol:1,machineId,epoch,controlFamilyId,ticket,proof}),
  });
  if (!response.ok) throw Error('enrollment refused: '+response.status);
  const data = await response.json();
  if (data.updateProtocol !== 1 || data.epoch !== epoch || !/^machine_[a-f0-9]{48}$/.test(data.credential)) throw Error('invalid enrollment response');
  save(priv+'enrollment.json',{board,controlFamilyId,machineId,epoch,credential:data.credential});
  fs.unlinkSync(pending);
} else throw Error('expected challenge [epoch] or redeem FAMILY_ID');
