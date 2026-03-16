import { H2CoreServer } from '@johntalton/http-core'
import { router } from './router.js'

const IPV6_ONLY = process.env['IPV6_ONLY'] === 'true'
const HOST = process.env['HOST'] ?? ''
const PORT = Number.parseInt(process.env['PORT'] ?? '8888')
const CREDENTIALS_HOST = (process.env['CREDENTIALS'] ?? '').split(',').map(c => c.trim()).filter(c => c.length > 0)
const SERVER_NAME = process.env['SERVER_NAME']

const server = new H2CoreServer(router, {
  ipv6Only: IPV6_ONLY,
  host: HOST,
  port: PORT,
  credentials: CREDENTIALS_HOST,
  serverName: SERVER_NAME
})
server.listen()

// 'SIGTERM', 'SIGKILL' 'SIGHUP
process.on('SIGINT', () => {
	if(server.closed) { process.exit() }
	server.close()
})
