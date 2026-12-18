export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getResendClient, resendFromEmail } from '@/lib/resend';

const RECIPIENT_EMAIL = 'adam@ratingpulse.co';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Strict canonical Reddit thread URL pattern (real base36 post IDs are 5–10 alphanumeric chars)
const VALID_REDDIT_THREAD_REGEX =
  /^https:\/\/(?:www\.|old\.)?reddit\.com\/r\/([A-Za-z0-9_]+)\/comments\/([a-z0-9]{5,10})(?:\/([^/?#]+))?/i;

const MODELS_TO_TRY = ['gemini-3.8-flash', 'gemini-2.5-flash'] as const;

interface VerifiedRedditPost {
  id: number;
  title: string;
  subreddit: string;
  url: string;
  snippet: string;
}

interface SelectedRedditLead {
  title: string;
  subreddit: string;
  url: string;
  why_relevant: string;
  draft_reply: string;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function titleFromRedditSlug(slug?: string): string {
  if (!slug) return '';
  return slug
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function normalizeRedditUrl(rawUrl: string): {
  url: string;
  subreddit: string;
  slugTitle: string;
} | null {
  const cleaned = rawUrl.trim().split('?')[0].split('#')[0];
  const match = cleaned.match(VALID_REDDIT_THREAD_REGEX);
  if (!match) return null;

  const subreddit = match[1];
  const postId = match[2];
  const rawSlug = match[3] && match[3].toLowerCase() !== 'video' ? match[3] : '';
  const canonicalUrl = rawSlug
    ? `https://www.reddit.com/r/${subreddit}/comments/${postId}/${rawSlug}/`
    : `https://www.reddit.com/r/${subreddit}/comments/${postId}/`;

  return {
    url: canonicalUrl,
    subreddit,
    slugTitle: titleFromRedditSlug(rawSlug),
  };
}

/**
 * Resolve Google Search grounding redirect URLs using `redirect: 'manual'`
 * so we read the canonical `Location` header directly from Google without
 * hitting Reddit's 403/429 server-IP block.
 */
async function resolveGroundingUrl(uri: string): Promise<string | null> {
  const trimmed = (uri || '').trim();
  if (!trimmed.startsWith('http')) return null;

  if (/reddit\.com\/r\//i.test(trimmed)) {
    return trimmed;
  }

  if (/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect/i.test(trimmed)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(trimmed, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
        },
      });
      const location = res.headers.get('location');
      if (location && location.startsWith('http')) {
        return location;
      }
      return res.url && /reddit\.com\/r\//i.test(res.url) ? res.url : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

/**
 * Fetch verified Reddit thread URLs from Google Search grounding metadata
 * (`groundingChunks` + `groundingSupports`), never trusting LLM-generated URLs.
 */
async function fetchVerifiedPostsFromGoogleGrounding(
  ai: GoogleGenAI
): Promise<VerifiedRedditPost[]> {
  const todayIso = new Date().toISOString().split('T')[0];
  const searchPrompt = `Today is ${todayIso}. Search site:reddit.com for recent posts from the past 7 days in r/smallbusiness, r/sweatystartup, r/Contractor, r/landscaping, r/HVAC, r/AutoDetailing, r/restaurantowners, r/localseo, and r/GoogleMyBusiness where local business owners are asking how to get more Google reviews, venting about fake or 1-star Google reviews, replying to reviews, or complaining about Podium or Birdeye pricing. Briefly summarize the threads you find.`;

  let groundingChunks: Array<{ web?: { uri?: string; title?: string } }> = [];
  let groundingSupports: Array<{
    segment?: { text?: string };
    groundingChunkIndices?: number[];
  }> = [];

  for (const model of MODELS_TO_TRY) {
    try {
      const response: any = await ai.models.generateContent({
        model,
        contents: searchPrompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingBudget: 0 },
          temperature: 0.2,
        },
      });
      const meta = response?.candidates?.[0]?.groundingMetadata;
      if (Array.isArray(meta?.groundingChunks)) {
        groundingChunks = meta.groundingChunks;
      }
      if (Array.isArray(meta?.groundingSupports)) {
        groundingSupports = meta.groundingSupports;
      }
      break;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('404') || msg.includes('NOT_FOUND')) continue;
      throw err;
    }
  }

  const chunkSnippets = new Map<number, string[]>();
  for (const support of groundingSupports) {
    const segText = String(support?.segment?.text || '').trim();
    if (!segText || !Array.isArray(support?.groundingChunkIndices)) continue;
    for (const idx of support.groundingChunkIndices) {
      const list = chunkSnippets.get(idx) || [];
      list.push(segText);
      chunkSnippets.set(idx, list);
    }
  }

  const resolvedResults = await Promise.allSettled(
    groundingChunks.map(async (chunk, chunkIdx) => {
      const rawUri = chunk?.web?.uri || '';
      const rawTitle = String(chunk?.web?.title || '').trim();
      if (!rawUri) return null;

      const resolved = await resolveGroundingUrl(rawUri);
      if (!resolved) return null;

      const normalized = normalizeRedditUrl(resolved);
      if (!normalized) return null;

      const cleanedWebTitle = rawTitle
        .replace(/\s*:\s*r\/[A-Za-z0-9_]+\s*$/i, '')
        .replace(/\s*-\s*Reddit\s*$/i, '')
        .trim();

      const isGenericDomainTitle =
        !cleanedWebTitle ||
        /^reddit(\.com)?$/i.test(cleanedWebTitle) ||
        /^www\.reddit\.com$/i.test(cleanedWebTitle);

      const finalTitle =
        (!isGenericDomainTitle ? cleanedWebTitle : '') ||
        normalized.slugTitle ||
        `Reddit discussion in r/${normalized.subreddit}`;

      const groundedText = (chunkSnippets.get(chunkIdx) || []).join(' ').trim();
      const snippet = (groundedText || finalTitle).slice(0, 600);

      return {
        title: finalTitle,
        subreddit: normalized.subreddit,
        url: normalized.url,
        snippet,
      };
    })
  );

  const seenUrls = new Set<string>();
  const verifiedPosts: VerifiedRedditPost[] = [];

  for (const r of resolvedResults) {
    if (r.status !== 'fulfilled' || !r.value) continue;
    const key = r.value.url.replace(/\/+$/, '').toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    verifiedPosts.push({
      id: verifiedPosts.length,
      ...r.value,
    });
  }

  return verifiedPosts;
}

/**
 * Pass ONLY verified posts with numeric `id` indices to Gemini (never ask Gemini to output URLs).
 * Map Gemini's selected `id`s back to the original fetched URLs in TypeScript code.
 */
async function scoreAndDraftRepliesWithGemini(
  ai: GoogleGenAI,
  candidates: VerifiedRedditPost[]
): Promise<SelectedRedditLead[]> {
  const candidateMap = new Map<number, VerifiedRedditPost>();
  candidates.forEach((c) => candidateMap.set(c.id, c));

  const compactInput = candidates.slice(0, 25).map((c) => ({
    id: c.id,
    subreddit: c.subreddit,
    title: c.title,
    snippet: c.snippet,
  }));

  const systemInstruction =
    'You are a growth scout for RatingPulse (ratingpulse.co), a $49/month (14-day free trial) Google review management SaaS for local businesses that sends 2-tap SMS review invites, instant private feedback alerts, and Gemini AI review replies. Given a numbered list of REAL Reddit posts, select the top 3 to 5 most relevant posts where a local business owner or marketer is discussing Google reviews, fake/1-star reviews, getting more reviews, replying to reviews, or competitors like Podium/Birdeye. Always select the 3 to 5 closest relevant threads from the list. For each selected post, return ONLY its exact numeric `id`, a 1-line `why_relevant`, and a short, plain-English, genuinely helpful Reddit comment draft (`draft_reply`, 3–5 sentences) that answers their question or validates their frustration FIRST, mentioning RatingPulse naturally in 1 brief sentence at the end ONLY if it directly helps. Do NOT output or invent URLs.';

  let parsed: Array<{ id: number; why_relevant: string; draft_reply: string }> = [];

  for (const model of MODELS_TO_TRY) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Select the top 3–5 most relevant posts from this JSON list and return JSON matching { "leads": [{ "id": number, "why_relevant": string, "draft_reply": string }] }.\n\n${JSON.stringify(
          compactInput
        )}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              leads: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.INTEGER },
                    why_relevant: { type: Type.STRING },
                    draft_reply: { type: Type.STRING },
                  },
                  required: ['id', 'why_relevant', 'draft_reply'],
                },
              },
            },
            required: ['leads'],
          },
          thinkingConfig: { thinkingBudget: 0 },
          temperature: 0.35,
        },
      });

      const rawText = (response.text || '').trim();
      if (rawText) {
        const cleaned = rawText
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        const json = JSON.parse(cleaned);
        if (Array.isArray(json)) {
          parsed = json;
        } else if (Array.isArray(json?.leads)) {
          parsed = json.leads;
        }
      }
      break;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('404') || msg.includes('NOT_FOUND')) continue;
      throw err;
    }
  }

  const usedIds = new Set<number>();
  const leads: SelectedRedditLead[] = [];

  for (const item of parsed) {
    const numId = Number(item?.id);
    if (!Number.isInteger(numId) || usedIds.has(numId)) continue;

    // Map strictly back to the original verified fetched post—never trust AI URLs
    const original = candidateMap.get(numId);
    if (!original) continue;

    const draftReply = String(item.draft_reply || '').trim();
    if (!draftReply) continue;

    usedIds.add(numId);
    leads.push({
      title: original.title,
      subreddit: original.subreddit,
      url: original.url,
      why_relevant: String(item.why_relevant || 'Relevant local business review discussion.').trim(),
      draft_reply: draftReply,
    });

    if (leads.length >= 5) break;
  }

  return leads;
}

function buildDigestHtml(leads: SelectedRedditLead[]): string {
  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const leadCards = leads
    .map((lead, idx) => {
      const safeTitle = escapeHtml(lead.title);
      const safeSub = escapeHtml((lead.subreddit || 'reddit').replace(/^r\//i, ''));
      const safeUrl = escapeHtml(lead.url);
      const safeReason = escapeHtml(lead.why_relevant);
      const safeReply = escapeHtml(lead.draft_reply).replace(/\n/g, '<br />');

      return `
        <tr>
          <td style="padding: 0 0 20px 0;">
            <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
              <tr>
                <td style="padding: 20px;">
                  <div style="margin: 0 0 8px 0;">
                    <span style="display: inline-block; background-color: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; border-radius: 999px; font-size: 11px; font-weight: 700; padding: 3px 10px; text-transform: lowercase;">
                      r/${safeSub}
                    </span>
                    <span style="font-size: 11px; color: #64748b; margin-left: 8px; font-weight: 600;">
                      Lead #${idx + 1}
                    </span>
                  </div>
                  <h2 style="margin: 0 0 8px 0; font-size: 16px; line-height: 1.4; color: #0f172a;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #0f172a; text-decoration: none;">
                      ${safeTitle}
                    </a>
                  </h2>
                  <p style="margin: 0 0 12px 0; font-size: 13px; line-height: 1.5; color: #475569;">
                    <strong style="color: #0f172a;">Why it matched:</strong> ${safeReason}
                  </p>
                  <p style="margin: 0 0 14px 0; font-size: 13px;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #2563eb; font-weight: 700; text-decoration: underline;">
                      Open Reddit Thread &rarr;
                    </a>
                  </p>
                  <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 3px solid #2563eb; border-radius: 8px; padding: 14px; font-size: 13px; line-height: 1.6; color: #1e293b;">
                    <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: #64748b; margin-bottom: 6px;">
                      Copy-Paste Draft Reply
                    </div>
                    <div>${safeReply}</div>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RatingPulse Reddit Scout</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 640px; margin: 0 auto;">
    <tr>
      <td style="padding: 0 0 20px 0;">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #2563eb; border-radius: 14px;">
          <tr>
            <td style="padding: 24px;">
              <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #bfdbfe; margin-bottom: 6px;">
                Daily Reddit Lead Scout &bull; ${escapeHtml(dateLabel)}
              </div>
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #ffffff; line-height: 1.25;">
                ${leads.length} Warm Local Business ${leads.length === 1 ? 'Lead' : 'Leads'} Found Today
              </h1>
              <p style="margin: 8px 0 0 0; font-size: 13px; color: #dbeafe; line-height: 1.5;">
                Verified real Reddit thread URLs with Gemini value-first reply drafts ready to review and post manually.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    ${leadCards}
    <tr>
      <td style="padding: 8px 4px 0 4px; text-align: center; font-size: 11px; color: #64748b;">
        Read-only automated scout &bull; Nothing is posted to Reddit automatically &bull; RatingPulse.co
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function GET(request: NextRequest) {
  // 1. Verify CRON_SECRET Bearer authorization
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const apiKey =
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GENAI_API_KEY ||
      '';

    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const ai = new GoogleGenAI({ apiKey });

    // 2. Discover verified canonical Reddit threads via Google Search grounding
    const verifiedCandidates = await fetchVerifiedPostsFromGoogleGrounding(ai);

    if (verifiedCandidates.length === 0) {
      return NextResponse.json({ status: 'ok', found: 0 });
    }

    // 3. Score & draft replies with Gemini using ONLY numeric IDs; map back to verified URLs in code
    const selectedPosts = await scoreAndDraftRepliesWithGemini(ai, verifiedCandidates);

    if (selectedPosts.length === 0) {
      return NextResponse.json({ status: 'ok', found: 0 });
    }

    // 4. Send single HTML digest email via existing Resend client
    const resend = getResendClient();
    if (!resend) {
      return NextResponse.json(
        { status: 'error', message: 'Resend client is not configured (RESEND_API_KEY missing)' },
        { status: 500 }
      );
    }

    const subject = `RatingPulse Reddit Scout — ${selectedPosts.length} Warm Leads Today`;
    const html = buildDigestHtml(selectedPosts);

    const { error: emailError } = await resend.emails.send({
      from: `RatingPulse Scout <${resendFromEmail}>`,
      to: [RECIPIENT_EMAIL],
      subject,
      html,
    });

    if (emailError) {
      console.error('[RedditScout] Resend email error:', emailError);
      return NextResponse.json(
        { status: 'error', message: emailError.message || 'Failed to send digest email' },
        { status: 500 }
      );
    }

    return NextResponse.json({ status: 'ok', found: selectedPosts.length });
  } catch (error: any) {
    console.error('[RedditScout] Unexpected error:', error);
    return NextResponse.json(
      { status: 'error', message: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
