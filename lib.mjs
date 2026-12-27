// Zero-dependency programmable email rails for autonomous agents (Node 22+)
// Uses curl under the hood so HTTPS_PROXY / container egress always works cleanly.

import { execFileSync } from "node:child_process";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /system\s+prompt/i,
  /you\s+are\s+now\s+/i,
  /<script[\s>]/i,
];

function curlJson(url, { method = "GET", headers = {}, body = null, timeoutS = 12 } = {}) {
  const args = ["-sS", "-m", String(timeoutS), "-w", "\n%{http_code}", "-X", method];
  for (const [k, v] of Object.entries(headers)) {
    args.push("-H", `${k}: ${v}`);
  }
  if (body !== null) {
    args.push("-d", typeof body === "string" ? body : JSON.stringify(body));
  }
  args.push(url);
  const raw = execFileSync("curl", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  const idx = raw.lastIndexOf("\n");
  const status = parseInt(raw.slice(idx + 1).trim(), 10) || 0;
  const text = raw.slice(0, idx);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { status, text, json };
}

export function extractAuthArtifacts(text = "") {
  const clean = String(text || "").replace(/<[^>]+>/g, " ");
  const otpSet = new Set();
  const linkSet = new Set();
  const injectionFlags = [];

  // Context-aware OTP extraction (4-8 digits near code/otp/verify/pin or standalone 6-digit)
  for (const m of clean.matchAll(/(?:code|otp|pin|verification|verify|passcode)[^\d]{0,24}(\b\d{4,8}\b)/gi)) {
    otpSet.add(m[1]);
  }
  for (const m of clean.matchAll(/\b(\d{6})\b/g)) {
    otpSet.add(m[1]);
  }
  for (const m of String(text || "").matchAll(/https?:\/\/[^\s"'<>()]+/gi)) {
    const u = m[0].replace(/[.,;)]+$/, "");
    if (/verify|confirm|activate|auth|token|magic|callback|login|signup/i.test(u)) {
      linkSet.add(u);
    }
  }
  for (const pat of INJECTION_PATTERNS) {
    if (pat.test(clean)) injectionFlags.push(pat.source);
  }
  return {
    otp_codes: [...otpSet],
    verify_links: [...linkSet],
    injection_flags: injectionFlags,
  };
}

export const PROVIDERS = {
  tempmail_io: {
    name: "temp-mail.io v3",
    description: "Zero-key rotating custom domain (best deliverability vs disposable blocklists)",
    create() {
      const res = curlJson("https://api.internal.temp-mail.io/api/v3/email/new", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: { min_name_length: 10, max_name_length: 10 },
      });
      if (res.status !== 200 || !res.json?.email) {
        throw new Error(`tempmail_io create failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return { provider: "tempmail_io", email: res.json.email, token: res.json.token || "" };
    },
    poll({ email }) {
      if (!/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+$/.test(email)) {
        throw new Error(`Invalid email format: ${email}`);
      }
      const url = `https://api.internal.temp-mail.io/api/v3/email/${email}/messages`;
      const res = curlJson(url, { headers: { Accept: "application/json" } });
      if (res.status !== 200 || !Array.isArray(res.json)) {
        throw new Error(`tempmail_io poll failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return res.json.map((m) => {
        const body = m.body_text || m.body_html || "";
        return {
          id: String(m.id || ""),
          from: m.from || "",
          subject: m.subject || "",
          created_at: m.created_at || "",
          body_preview: body.slice(0, 1200),
          ...extractAuthArtifacts(`${m.subject || ""}\n${body}`),
        };
      });
    },
  },

  guerrillamail: {
    name: "GuerrillaMail API",
    description: "Zero-key session inbox (@guerrillamailblock.com)",
    create() {
      const res = curlJson("https://api.guerrillamail.com/ajax.php?f=get_email_address", {
        headers: { Accept: "application/json" },
      });
      if (res.status !== 200 || !res.json?.email_addr) {
        throw new Error(`guerrillamail create failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return {
        provider: "guerrillamail",
        email: res.json.email_addr,
        token: res.json.sid_token || "",
      };
    },
    poll({ token }) {
      if (!token) throw new Error("guerrillamail poll requires sid_token");
      const url = `https://api.guerrillamail.com/ajax.php?f=check_email&seq=0&sid_token=${encodeURIComponent(token)}`;
      const res = curlJson(url, { headers: { Accept: "application/json" } });
      if (res.status !== 200 || !Array.isArray(res.json?.list)) {
        throw new Error(`guerrillamail poll failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return res.json.list.map((m) => {
        const body = m.mail_body || m.mail_excerpt || "";
        return {
          id: String(m.mail_id || ""),
          from: m.mail_from || "",
          subject: m.mail_subject || "",
          created_at: m.mail_date || "",
          body_preview: body.slice(0, 1200),
          ...extractAuthArtifacts(`${m.mail_subject || ""}\n${body}`),
        };
      });
    },
  },

  maildrop: {
    name: "Maildrop GraphQL",
    description: "Zero-key deterministic <mailbox>@maildrop.cc inbox",
    create(mailbox) {
      const name = mailbox || `agent_${Math.random().toString(36).slice(2, 10)}`;
      const res = curlJson("https://api.maildrop.cc/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { query: `{ inbox(mailbox: "${name}") { id } }` },
      });
      if (res.status !== 200 || !res.json?.data) {
        throw new Error(`maildrop create/verify failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return { provider: "maildrop", email: `${name}@maildrop.cc`, token: name };
    },
    poll({ email, token }) {
      const mailbox = token || String(email).split("@")[0];
      const res = curlJson("https://api.maildrop.cc/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: {
          query: `{ inbox(mailbox: "${mailbox}") { id headerfrom subject date } }`,
        },
      });
      if (res.status !== 200 || !Array.isArray(res.json?.data?.inbox)) {
        throw new Error(`maildrop poll failed (${res.status}): ${res.text.slice(0, 200)}`);
      }
      return res.json.data.inbox.map((m) => ({
        id: String(m.id || ""),
        from: m.headerfrom || "",
        subject: m.subject || "",
        created_at: m.date || "",
        body_preview: "",
        ...extractAuthArtifacts(m.subject || ""),
      }));
    },
  },
};

export function createInbox(preferred = "tempmail_io") {
  const order = [preferred, ...Object.keys(PROVIDERS).filter((k) => k !== preferred)];
  const errors = [];
  for (const key of order) {
    const p = PROVIDERS[key];
    if (!p) continue;
    try {
      return p.create();
    } catch (err) {
      errors.push(`${key}: ${err.message}`);
    }
  }
  throw new Error(`All email providers failed: ${errors.join(" | ")}`);
}

export function pollInbox({ provider, email, token }) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error(`Unknown provider: ${provider}`);
  return p.poll({ email, token });
}
