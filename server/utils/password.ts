import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto'
import type {
  BinaryLike,
  ScryptOptions,
} from 'node:crypto'
import { promisify } from 'node:util'
import { ServiceError } from './service-error'

const SCRYPT_COST = 131_072
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const SCRYPT_KEY_LENGTH = 64
const SCRYPT_MAX_MEMORY = 256 * 1024 * 1024
const PASSWORD_HASH_VERSION = 1
const PASSWORD_SALT_LENGTH = 16
const DUMMY_SALT = Buffer.from('fur-forge-dummy-login-salt')
const scrypt = promisify(scryptCallback) as (
  password: BinaryLike,
  salt: BinaryLike,
  keyLength: number,
  options: ScryptOptions,
) => Promise<Buffer>

export function validateNewPassword(password: string) {
  if (password.length < 12 || password.length > 256) {
    throw new Error('Password must contain 12 to 256 characters.')
  }
}

const MAX_CONCURRENT_DERIVATIONS = 2
let activeDerivations = 0

async function derive(password: string, salt: Buffer) {
  if (activeDerivations >= MAX_CONCURRENT_DERIVATIONS) {
    throw new ServiceError(429, 'RATE_LIMITED', 'Too many requests. Try again later.')
  }
  activeDerivations++
  try {
    return await scrypt(password, salt, SCRYPT_KEY_LENGTH, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLELIZATION,
      maxmem: SCRYPT_MAX_MEMORY,
    })
  }
  finally {
    activeDerivations--
  }
}

export async function hashAdminPassword(password: string) {
  validateNewPassword(password)
  const salt = randomBytes(PASSWORD_SALT_LENGTH)
  const digest = await derive(password, salt)

  return [
    'scrypt',
    `v=${PASSWORD_HASH_VERSION}`,
    `N=${SCRYPT_COST}`,
    `r=${SCRYPT_BLOCK_SIZE}`,
    `p=${SCRYPT_PARALLELIZATION}`,
    salt.toString('base64url'),
    digest.toString('base64url'),
  ].join('$')
}

export async function verifyAdminPassword(hash: string, password: string) {
  const [
    algorithm,
    version,
    cost,
    blockSize,
    parallelization,
    encodedSalt,
    encodedDigest,
  ] = hash.split('$')

  if (
    algorithm !== 'scrypt'
    || version !== `v=${PASSWORD_HASH_VERSION}`
    || cost !== `N=${SCRYPT_COST}`
    || blockSize !== `r=${SCRYPT_BLOCK_SIZE}`
    || parallelization !== `p=${SCRYPT_PARALLELIZATION}`
    || !encodedSalt
    || !encodedDigest
  ) {
    return false
  }

  const salt = Buffer.from(encodedSalt, 'base64url')
  const expected = Buffer.from(encodedDigest, 'base64url')
  if (
    salt.length !== PASSWORD_SALT_LENGTH
    || expected.length !== SCRYPT_KEY_LENGTH
  ) {
    return false
  }

  const actual = await derive(password, salt)
  return timingSafeEqual(expected, actual)
}

export async function burnPasswordCheck(password: string) {
  await derive(password, DUMMY_SALT)
}
