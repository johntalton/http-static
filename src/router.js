import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable} from 'node:stream'

import { Challenge, MIME_TYPE_OCTET_STREAM, Range } from '@johntalton/http-util/headers'
import { RANGE_UNITS_BYTES } from '@johntalton/http-util/response'

import { RateLimiter } from './limit.js'

/** @import { Router, NonEmptyArray } from '@johntalton/http-core' */

const ROOT = './public'

const CONTENT_TYPE_MAP = new Map([
	[ '.html', 'text/html; charset=UTF-8'],
	[ '.css',  'text/css; charset=UTF-8' ],
	[ '.js',   'application/javascript; charset=UTF-8' ],
	[ '.json', 'application/json' ],
	[ '.wasm', 'application/wasm' ],
	[ '.xml',  'application/xml'],
	[ '.xsd',  'application/xml'],
	[ '.xsl',  'application/xml'],

	[ '.svg',  'image/svg+xml' ],
	[ '.tif',  'image/tiff'],
	[ '.tiff', 'image/tiff'],
	[ '.jpg',  'image/jpeg'],
	[ '.jpeg', 'image/jpeg'],
	[ '.png',  'mage/png' ],

	[ '.mov', 'video/quicktime'],

	[ '.ttf',  'font/ttf' ],
	[ '.woff', 'font/woff' ],
	[ '.wof2', 'font/woff2' ],

	[ '.gz', '' ],
	[ '.zip', 'application/zip' ]
])

const STORAGE = new Map()
const POLICY = {
	name: 'ip/rps',
	quota: 10,
	size: 20,
	quotaUnits: 'requests',
	windowSeconds: 10
}

/**
 * @template T
 * @param {Array<T>} ary
 * @returns {ary is NonEmptyArray<T>}
 */
export function isNonEmptyArray(ary) {
	return ary.length >= 1
}


/** @type {Router} */
async function routeForm(state) {
	if(state.type !== 'request') { return state }

	console.log('content type header', state.headers['content-type'])
	console.log('content type', state.body.contentType)
	console.log('submitted form')
	const data = await state.body.formData()
	// for(const [ key, value ] of data) {
	// 	const content = data.get(key)
	// 	console.log('fd data', key, content)
	// }

	const referer = state.headers['referer'] ?? ''

	return { ...state, type: 'see-other', location: new URL(referer) }
}

/** @type {Router} */
async function routeResults(state) {
	if(state.type !== 'request') { return state }

	return { ...state, type: '404', message: 'not found' }
}

/** @type {Router} */
async function routeSecure(state) {
	if(state.type !== 'request') { return state }

	const token = state.headers['authorization']

	if(token) {
		const BASIC = 'Basic'
		const BEARER = 'Bearer'

		if(token.startsWith(BASIC)) {
			// Basic dGVzdDoxMjM=
			// @ts-expect-error
			const buffer = Uint8Array.fromBase64(token.split(' ')[1])
			const decoder = new TextDecoder('utf8', { fatal: false, ignoreBOM: true })
			const result = decoder.decode(buffer)
			const [ user, pass ] = result.split(':')

			if(user === 'admin' && pass === '123') {
				return { ...state, type: 'forbidden' }
			}
		}
		else if(token.startsWith(BEARER)) {

		}
	}

	return { ...state, type: 'unauthorized', challenge: [ Challenge.basic('Access'), Challenge.bearer('realM', 'read write') ] }
}

/** @type {Router} */
export async function router(state) {
	if(state.type !== 'request') { return state }

	console.log(`[${state.streamId}] ${state.method} ${state.url.pathname}`)
	console.log('origin', state.meta.origin)

	const limit = RateLimiter.test(STORAGE, `key:${state.client.ip}`, POLICY)
	if(limit.limit) {
		//
		return { ...state, type: 'too-many-requests', limit, policies: [ POLICY ] }
	}

	if(state.url.pathname === '/form') { return routeForm(state) }
	if(state.url.pathname === '/results') { return routeResults(state) }
	if(state.url.pathname === '/secure') { return routeSecure(state) }

	const filepath = state.url.pathname
		.replace(/^\/+|\/+$/g, '')
		//.replace(/[^a-z0-9\.\-\_]/gi, '_')

	const root = path.resolve(ROOT)
	const fullPath = path.join(root, filepath)

	if(!fullPath.startsWith(root)) {
		console.log('path not scoped', root, fullPath)
		return { ...state, type: '404', message: 'invalid path' }
	}

	try {
		const stat = await fs.stat(fullPath)
		const fullIndexedPath = stat.isDirectory() ? path.join(fullPath, 'index.html') : fullPath
		await fs.access(fullIndexedPath, fs.constants.R_OK)
		const parsedPath = path.parse(fullIndexedPath)

		const contentType = CONTENT_TYPE_MAP.get(parsedPath.ext) ?? MIME_TYPE_OCTET_STREAM

		if(state.method === 'HEAD') {
			const contentLength = stat.size
			return { ...state, type: 'bytes', obj: undefined, contentType, contentLength, etag: undefined, acceptRanges: 'bytes'}
		}

		const parsedRange = Range.parse(state.headers.range)
		const ranges = Range.normalize(parsedRange, stat.size)
		if(ranges !== undefined && ranges.ranges.length !== 0) {
			// console.log('fetch range', parsedRange, ranges)

			if(ranges.exceeds || ranges.overlap) {
				return { ...state, type: 'not-satisfiable', contentLength: stat.size }
			}

			const objs = ranges.ranges.map(range => {
				const partialStream = Readable.toWeb(createReadStream(fullIndexedPath, {
					start: range.start,
					end: range.end,
					// signal: AbortSignal.timeout(10 * 1000)
				}))
				return {
					obj: partialStream,
					range: { range, units: RANGE_UNITS_BYTES, size: stat.size }
				}
			})

			if(!isNonEmptyArray(objs)) {
				return { ...state, type: 'not-satisfiable', contentLength: stat.size }
			}

			return { ...state, type: 'partial-bytes', objs, contentType, contentLength: stat.size, etag: undefined }
		}

		const content = await fs.readFile(fullIndexedPath, { flag: 'r', signal: state.shutdownSignal })
		return { ...state, type: 'bytes', obj: content, contentType, contentLength: content.byteLength, maxAge: 60, etag: undefined, acceptRanges: 'bytes' }
	}
	catch(e) {
		console.log('error', e)
		return { ...state, type: '404', message: 'not found' }
	}
}
