import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const MAX_MESSAGES = 50;
const MAX_MESSAGE_AGE_MS = 24 * 60 * 60 * 1000;

function encryptLink(link, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(link, 'utf8'), cipher.final()]);
  return { nonce, ciphertext, tag: cipher.getAuthTag() };
}

function decryptLink(encrypted, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, encrypted.nonce);
  decipher.setAuthTag(encrypted.tag);
  return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
}

export function createDevelopmentMailer({ nodeEnv, appOrigin }) {
  const encryptionKey = randomBytes(32);
  const messages = [];
  return {
    isAvailable: nodeEnv !== 'production',
    isDevelopmentMailbox: nodeEnv !== 'production',
    async send({ to, subject, link }) {
      if (nodeEnv === 'production') {
        const error = new Error('No production email provider is configured');
        error.code = 'EMAIL_DELIVERY_NOT_CONFIGURED';
        throw error;
      }
      const encryptedLink = encryptLink(new URL(link, appOrigin).toString(), encryptionKey);
      messages.push({
        id: randomUUID(),
        to,
        subject,
        encryptedLink,
        createdAt: Date.now(),
      });
      const now = Date.now();
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (now - messages[index].createdAt > MAX_MESSAGE_AGE_MS) messages.splice(index, 1);
      }
      if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
    },
    takeMessages(email) {
      const now = Date.now();
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (now - messages[index].createdAt > MAX_MESSAGE_AGE_MS) messages.splice(index, 1);
      }
      const normalizedEmail = email.trim().toLowerCase();
      const selected = messages.filter((message) => message.to === normalizedEmail).map((message) => ({
        id: message.id,
        to: message.to,
        subject: message.subject,
        link: decryptLink(message.encryptedLink, encryptionKey),
        createdAt: new Date(message.createdAt).toISOString(),
      }));
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index].to === normalizedEmail) messages.splice(index, 1);
      }
      return selected;
    },
  };
}
