import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scrypt = promisify(scryptCallback);
const HASH_PREFIX = 'scrypt';
const KEY_LENGTH = 64;

export async function hashPassword(password: string) {
    const salt = randomBytes(16).toString('hex');
    const derivedKey = await scrypt(password, salt, KEY_LENGTH) as Buffer;
    return `${HASH_PREFIX}$${salt}$${derivedKey.toString('hex')}`;
}

export async function verifyPassword(password: string, storedPassword: string) {
    if (typeof password !== 'string' || typeof storedPassword !== 'string') {
        return false;
    }

    const parts = storedPassword.split('$');
    const [prefix, salt, key] = parts;

    if (prefix !== HASH_PREFIX || !salt || !key || parts.length !== 3) {
        const a = Buffer.from(password, 'utf8');
        const b = Buffer.from(storedPassword, 'utf8');
        if (a.length !== b.length) return false;
        return timingSafeEqual(a, b);
    }

    if (key.length !== KEY_LENGTH * 2 || !/^[0-9a-f]+$/i.test(key)) {
        return false;
    }

    const storedKey = Buffer.from(key, 'hex');
    if (storedKey.length !== KEY_LENGTH) {
        return false;
    }

    const derivedKey = await scrypt(password, salt, KEY_LENGTH) as Buffer;

    return storedKey.length === derivedKey.length && timingSafeEqual(storedKey, derivedKey);
}

export function isHashedPassword(password: string) {
    return password.startsWith(`${HASH_PREFIX}$`);
}
