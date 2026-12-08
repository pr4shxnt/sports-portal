import type { SendMailOptions, Transporter } from "nodemailer";
import addressparser from "nodemailer/lib/addressparser/index.js";
import User from "../models/User.js";
import EmailSuppression from "../models/EmailSuppression.js";

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const getRevokedEmails = async (emails: string[]): Promise<Set<string>> => {
  if (!emails.length) return new Set();
  const normalized = [...new Set(emails.map(normalizeEmail))];
  const suppressed = await EmailSuppression.find({ email: { $in: normalized } }).select("email").lean();
  const users = await User.find({
    isBanned: true,
    email: { $in: [...new Set(emails.map(normalizeEmail))].map((email) =>
      new RegExp(`^${escapeRegex(email)}$`, "i")) },
  }).select("email").lean();
  return new Set([...suppressed, ...users].map((user) => normalizeEmail(user.email)));
};

const parseRecipients = (input: SendMailOptions["to"]) => {
  if (!input) return [];
  const items = Array.isArray(input) ? input : [input];
  return items.flatMap((item) => typeof item === "string"
    ? addressparser(item, { flatten: true })
    : [item]);
};

// Check at delivery time so stale subscription lists and queued invitations
// cannot send to accounts whose membership has since been revoked.
export const sendActiveMemberMail = async (
  options: SendMailOptions,
  createTransport: () => Transporter,
) => {
  const to = parseRecipients(options.to);
  const cc = parseRecipients(options.cc);
  const bcc = parseRecipients(options.bcc);
  const revoked = await getRevokedEmails([...to, ...cc, ...bcc].map((recipient) => recipient.address));
  const allowed = (recipients: typeof to) => recipients.filter((recipient) =>
    !revoked.has(normalizeEmail(recipient.address)));
  const recipients = { to: allowed(to), cc: allowed(cc), bcc: allowed(bcc) };
  if (!recipients.to.length && !recipients.cc.length && !recipients.bcc.length) return;
  // Regenerate the SMTP envelope from the filtered recipients.
  await createTransport().sendMail({ ...options, ...recipients, envelope: undefined });
};
