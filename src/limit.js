/** @import { RateLimitPolicyInfo, RateLimitInfo } from '@johntalton/http-util' */

/**
 * @typedef {Object} TokenBucketInfo
 * @property {number} count
 * @property {number} lastFill
 */

/**
 * @typedef {Object} TokenBucketResult
 * @property {boolean} limit
 */

const MILLISECONDS_IN_SECONDS = 1000

export class RateLimiter {
	/**
	 * @param {Map<string, TokenBucketInfo>} store
	 * @param {string} key
	 * @param {RateLimitPolicyInfo} policy
	 * @param {number} [cost = 1]
	 * @returns {RateLimitInfo & TokenBucketResult}
	 */
	static test(store, key, policy, cost = 1) {
		const now = performance.now()
		const tokenBucket = store.get(key) ?? { count: policy.size, lastFill: now }
		if(!store.has(key)) { store.set(key, tokenBucket) }

		const deltaSecs = (now - tokenBucket.lastFill) / MILLISECONDS_IN_SECONDS
		const policyRate = policy.quota / policy.windowSeconds
		const expectedTokens = Math.floor(deltaSecs * policyRate)
		if(expectedTokens > 0) {
			tokenBucket.count = Math.min(tokenBucket.count + expectedTokens, policy.size)
			tokenBucket.lastFill = now
		}

		const limit = (tokenBucket.count - cost) < 0
		if(!limit) { tokenBucket.count -= cost }

		return {
			limit,
			name: policy.name,
			remaining: tokenBucket.count,
			resetSeconds: 1 / policyRate,
			partitionKey: policy.partitionKey
		}
	}
}
