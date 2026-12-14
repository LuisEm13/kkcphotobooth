import { randomBytes, createHash } from 'node:crypto'
const origin = new URL(process.argv[2] || 'http://localhost:5173')
if (origin.protocol !== 'https:' && origin.hostname !== 'localhost')
  throw Error('Use HTTPS on a deployed station.')
const code = randomBytes(32).toString('hex')
const hash = createHash('sha256').update(code).digest('hex')
console.log(
  "insert into public.station_invites (code_hash,device_name) values ('" +
    hash +
    "','KKC station');",
)
console.log(
  'Use once within ten minutes of inserting the hash. Open on the station only.',
)
console.log(origin.origin + '/#setup=' + code)
