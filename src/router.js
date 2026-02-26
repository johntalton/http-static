import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable} from 'node:stream'
import path from 'node:path'
import { MIME_TYPE_OCTET_STREAM, Range } from '@johntalton/http-util/headers'
import { RANGE_UNITS_BYTES } from '@johntalton/http-util/response'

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

/**
 * @template T
 * @param {Array<T>} ary
 * @returns {ary is NonEmptyArray<T>}
 */
export function isNonEmptyArray(ary) {
	return ary.length >= 1
}

/** @type {Router} */
export async function router(state) {
	if(state.type !== 'request') { return state }

	console.log(`[${state.streamId}] ${state.method} ${state.url.pathname}`)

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
