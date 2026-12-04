/**
 * What a business shows of itself on its public page besides its services: the links to its social networks and its frequently asked questions. Both are optional and both are written
 * by the owner, so what arrives is cleaned here, in one place, by every service that takes it (the registration, the settings) and never trusted as it comes.
 */

export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'tiktok', 'whatsapp', 'linkedin'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
/** The link of each network the business has, as the address a visitor is sent to (`https://…`); a network the business does not have is absent */
export type SocialLinks = Partial<Record<SocialNetwork, string>>;

/** The hosts each network is allowed to link to (and their `www.` / `m.` forms): a link to anywhere else is not a link of that network */
const HOSTS: Record<Exclude<SocialNetwork, 'whatsapp'>, readonly string[]> = {
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  tiktok: ['tiktok.com'],
  linkedin: ['linkedin.com'],
};

/** What the address of a person or page looks like on each network when only the name is given (`@casa` or `casa`) */
const PROFILE_URL: Record<Exclude<SocialNetwork, 'whatsapp'>, (name: string) => string> = {
  facebook: (name) => `https://www.facebook.com/${name}`,
  instagram: (name) => `https://www.instagram.com/${name}`,
  x: (name) => `https://x.com/${name}`,
  tiktok: (name) => `https://www.tiktok.com/@${name}`,
  linkedin: (name) => `https://www.linkedin.com/company/${name}`,
};

const HANDLE = /^[A-Za-z0-9._-]{1,60}$/;
export const MAX_SOCIAL_LINK_LENGTH = 200;

/**
 * The address a visitor goes to for one network, from whatever the owner typed: a full link (kept, as `https`, only if it is on a host of that network), a name (`@casa`, `casa`: turned
 * into the address of the profile) or, for WhatsApp, a phone number with or without `+`, spaces or dashes (turned into `https://wa.me/<digits>`). `null` when it is not usable.
 */
export function normalizeSocialLink(network: SocialNetwork, input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const text = input.trim();
  if (text === '' || text.length > MAX_SOCIAL_LINK_LENGTH) {
    return null;
  }
  if (network === 'whatsapp') {
    // A pasted wa.me / whatsapp link is read for its number; anything else is read as a number
    const fromLink = /^(?:https?:\/\/)?(?:api\.whatsapp\.com\/send\?phone=|wa\.me\/|(?:www\.)?whatsapp\.com\/)\+?(\d{8,15})/i.exec(text);
    const digits = fromLink ? fromLink[1] : /^\+?[\d\s().-]+$/.test(text) ? text.replace(/\D/g, '') : '';
    return /^\d{8,15}$/.test(digits) ? `https://wa.me/${digits}` : null;
  }
  if (/^https?:\/\//i.test(text) || /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\//i.test(text)) {
    try {
      const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      const host = url.hostname.toLowerCase().replace(/^(?:www|m|mobile|web)\./, '');
      if (!HOSTS[network].includes(host) || url.username || url.password) {
        return null;
      }
      url.protocol = 'https:';
      url.hash = '';
      return url.toString();
    } catch {
      return null;
    }
  }
  const name = text.replace(/^@/, '');
  return HANDLE.test(name) ? PROFILE_URL[network](name) : null;
}

/**
 * The links of a business from what the owner typed: an object by network. A network left empty is left out; a network written but not usable is reported in `invalid` (the caller
 * answers a 400 with it, or drops it), and anything that is not one of the six networks is ignored.
 */
export function normalizeSocialLinks(input: unknown): { links: SocialLinks; invalid: SocialNetwork[] } {
  const links: SocialLinks = {};
  const invalid: SocialNetwork[] = [];
  if (typeof input === 'object' && input !== null) {
    for (const network of SOCIAL_NETWORKS) {
      const value = (input as Record<string, unknown>)[network];
      if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
        continue;
      }
      const link = normalizeSocialLink(network, value);
      if (link) {
        links[network] = link;
      } else {
        invalid.push(network);
      }
    }
  }
  return { links, invalid };
}

/** One frequently asked question of a business, with its answer */
export interface FaqEntry {
  question: string;
  answer: string;
}

export const MAX_FAQ_ENTRIES = 20;
export const MAX_FAQ_QUESTION_LENGTH = 200;
export const MAX_FAQ_ANSWER_LENGTH = 1500;

/**
 * The questions of a business from what the owner wrote: the spaces at both ends taken off, an entry without a question or without an answer dropped (an unanswered question is not
 * published), and no more than `MAX_FAQ_ENTRIES`. Question and answer longer than their limits make the entry invalid (`invalid` counts them, nothing is cut silently).
 */
export function normalizeFaqs(input: unknown): { faqs: FaqEntry[]; invalid: number } {
  const faqs: FaqEntry[] = [];
  let invalid = 0;
  if (Array.isArray(input)) {
    for (const entry of input) {
      const question = typeof entry?.question === 'string' ? entry.question.trim().replace(/\s+/g, ' ') : '';
      const answer = typeof entry?.answer === 'string' ? entry.answer.trim() : '';
      if (question === '' || answer === '') {
        continue;
      }
      if (question.length > MAX_FAQ_QUESTION_LENGTH || answer.length > MAX_FAQ_ANSWER_LENGTH) {
        invalid += 1;
        continue;
      }
      faqs.push({ question, answer });
    }
  }
  return { faqs: faqs.slice(0, MAX_FAQ_ENTRIES), invalid: invalid + Math.max(0, faqs.length - MAX_FAQ_ENTRIES) };
}
