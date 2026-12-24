import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Tells how a value was encrypted, so that another way can be added beside it one day. */
const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;

/** The value is there, but this ENCRYPTION_KEY does not open it. The message holds no part of it. */
export class CannotDecrypt extends Error {}

/**
 * Encrypts what must stay secret even from someone who has a copy of the database. The key is not
 * in the database: it comes from ENCRYPTION_KEY, and without it nothing can be read again.
 *
 * `place` says where the value belongs, such as `people.spiritual_details:<person id>`. It is not
 * secret and not stored. Decrypting with another place fails, so nobody who can write to the
 * database can pass off one record's value as another's.
 */
export class Encryption {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    this.#key = key;
  }

  /** Gives a text to store. The same value gives another text each time, so it cannot be searched. */
  encrypt(value: string, place: string): string {
    const nonce = randomBytes(NONCE_LENGTH);
    const cipher = createCipheriv(ALGORITHM, this.#key, nonce, { authTagLength: TAG_LENGTH });
    cipher.setAAD(Buffer.from(place));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${VERSION}.${Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url')}`;
  }

  decrypt(stored: string, place: string): string {
    const [version, content = ''] = stored.split('.');
    if (version !== VERSION)
      throw new CannotDecrypt(`A value for ${place} is not encrypted as expected`);
    const bytes = Buffer.from(content, 'base64url');
    const nonce = bytes.subarray(0, NONCE_LENGTH);
    const tag = bytes.subarray(NONCE_LENGTH, NONCE_LENGTH + TAG_LENGTH);
    try {
      const decipher = createDecipheriv(ALGORITHM, this.#key, nonce, { authTagLength: TAG_LENGTH });
      decipher.setAAD(Buffer.from(place));
      decipher.setAuthTag(tag);
      const encrypted = bytes.subarray(NONCE_LENGTH + TAG_LENGTH);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch (cause) {
      throw new CannotDecrypt(
        `A value for ${place} cannot be decrypted. Either ENCRYPTION_KEY is not the one it was encrypted with, or the value was changed or moved`,
        { cause },
      );
    }
  }
}
