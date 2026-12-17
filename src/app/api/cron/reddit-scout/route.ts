export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { getResendClient, resendFromEmail } from '@/lib/resend';

const RECIPIENT_EMAIL = 'adam@ratingpulse.co';

const GEMINI_SYSTEM_INSTRUCTION =
  'You are a growth scout for RatingPulse (ratingpulse.co), a $25/month (14-day free trial) Google review management SaaS for local businesses that automates SMS review invites, 1-star alerts, and AI-drafted replies. Use Google Search grounding to find real, recent Reddit threads from the past 7 days where local business owners are genuinely asking for help or venting about Google reviews, fake/negative reviews, replying to reviews, or expensive competitors like Podium/Birdeye. Skip spam, self-promotion, or unrelated posts. For each selected post, write a short, plain-English, genuinely helpful Reddit comment draft (3–5 sentences) that answers their actual question or validates their frustration FIRST. Only mention RatingPulse (ratingpulse.co, $25/mo, 14-day free trial) naturally in 1 brief sentence at the end IF it directly solves their issue—never sound like an ad or a bot. Return ONLY a raw JSON array (no markdown code fences, no extra prose): `[{"title": "...", "subreddit": "...", "url": "...", "why_relevant": "...", "draft_reply": "..."}]`.';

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
                Discovered via Gemini with Google Search grounding from recent Reddit threads over the past 7 days, with value-first reply drafts ready to review and post manually.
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

function extractJsonArray(rawText: string): any[] {
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(stripped);
    if (Array.isArray(direct)) return direct;
  } catch {
    // Fallback: extract the first JSON array substring from the response
  }

  const start = stripped.indexOf('[');
  const end = stripped.lastIndexOf(']');
  if (start !== -1 && end > start) {
    try {
      const sliced = JSON.parse(stripped.slice(start, end + 1));
      if (Array.isArray(sliced)) return sliced;
    } catch {
      // fall through
    }
  }

  return [];
}

async function discoverLeadsWithGeminiSearch(): Promise<SelectedRedditLead[]> {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENAI_API_KEY ||
    '';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const todayIso = new Date().toISOString().split('T')[0];
  const model = 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const userPrompt = `Today is ${todayIso}. Use Google Search to search site:reddit.com for recent Reddit posts from the past 7 days in these local business and SEO subreddits:
r/smallbusiness, r/sweatystartup, r/Contractor, r/landscaping, r/HVAC, r/AutoDetailing, r/restaurantowners, r/localseo, r/GoogleMyBusiness.

Look specifically for business owners asking about or venting about:
- getting more Google reviews
- dealing with unfair 1-star or fake Google reviews
- complaining about Podium or Birdeye pricing
- replying to customer reviews

Select the top 3 to 5 most relevant real Reddit posts you find via Google Search (only include real reddit.com thread URLs returned by search). For each post, write a short, plain-English, value-first Reddit comment draft (3–5 sentences) that answers their question or validates their frustration first, and mentions RatingPulse (ratingpulse.co, $25/mo, 14-day free trial) naturally in 1 brief sentence at the end ONLY if it directly helps.

Return ONLY a strict JSON array with no markdown fences or extra text:
[{ "title": string, "subreddit": string, "url": string, "why_relevant": string, "draft_reply": string }]
If no genuinely relevant recent posts are found, return [].`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      tools: [{ googleSearch: {} }],
      generationConfig: {
        temperature: 0.4,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const rawText: string =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || '')
      .join('')
      .trim() || '[]';

  const parsed = extractJsonArray(rawText);

  const seenUrls = new Set<string>();
  const leads: SelectedRedditLead[] = [];

  for (const item of parsed) {
    if (
      !item ||
      typeof item.title !== 'string' ||
      typeof item.url !== 'string' ||
      typeof item.draft_reply !== 'string'
    ) {
      continue;
    }

    const title = item.title.trim();
    const url = item.url.trim();
    const draftReply = item.draft_reply.trim();
    if (!title || !url.startsWith('http') || !draftReply) continue;

    const normalizedUrl = url.split('?')[0].replace(/\/+$/, '');
    if (seenUrls.has(normalizedUrl)) continue;
    seenUrls.add(normalizedUrl);

    const subFromUrl = url.match(/reddit\.com\/r\/([^/?#]+)/i)?.[1];
    const subreddit = String(item.subreddit || subFromUrl || 'reddit')
      .trim()
      .replace(/^r\//i, '');

    leads.push({
      title,
      subreddit,
      url,
      why_relevant: String(item.why_relevant || 'Relevant local business review discussion.').trim(),
      draft_reply: draftReply,
    });

    if (leads.length >= 5) break;
  }

  return leads;
}

export async function GET(request: NextRequest) {
  // 1. Verify CRON_SECRET Bearer authorization
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 2. Discover & filter top 3–5 relevant Reddit threads via Gemini with Google Search grounding
    const selectedPosts = await discoverLeadsWithGeminiSearch();

    if (selectedPosts.length === 0) {
      return NextResponse.json({ status: 'ok', found: 0 });
    }

    // 3. Send single HTML digest email via existing Resend client
    const resend = getResendClient();
    if (!resend) {
      return NextResponse.json(
        { status: 'error', error: 'Resend client is not configured (RESEND_API_KEY missing)' },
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
        { status: 'error', error: emailError.message || 'Failed to send digest email' },
        { status: 500 }
      );
    }

    return NextResponse.json({ status: 'ok', found: selectedPosts.length });
  } catch (err: any) {
    console.error('[RedditScout] Unexpected error:', err);
    return NextResponse.json(
      { status: 'error', error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
