export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { getResendClient, resendFromEmail } from '@/lib/resend';

const PULLPUSH_ENDPOINT = 'https://api.pullpush.io/reddit/search/submission/';
const TARGET_SUBREDDITS =
  'smallbusiness,sweatystartup,Contractor,landscaping,HVAC,AutoDetailing,restaurantowners,localseo,GoogleMyBusiness';
const SEARCH_KEYWORDS = ['google review', '1 star review', 'birdeye', 'podium'] as const;

const RECIPIENT_EMAIL = 'adam@ratingpulse.co';
const MAX_AGE_MS = 72 * 60 * 60 * 1000; // 72 hours

const GEMINI_SYSTEM_INSTRUCTION =
  'You are a growth scout for RatingPulse (ratingpulse.co), a $25/month (14-day free trial) Google review management SaaS for local businesses that automates SMS review invites, 1-star alerts, and AI-drafted replies. Select the top 3 to 5 most relevant Reddit posts where a local business owner is genuinely asking for help or venting about Google reviews, fake/negative reviews, or expensive competitors like Podium/Birdeye. Skip spam, self-promotion, or unrelated posts. For each selected post, write a short, plain-English, genuinely helpful Reddit comment draft (3–5 sentences) that answers their actual question or validates their frustration FIRST. Only mention RatingPulse naturally in 1 brief sentence at the end IF it directly solves their issue—never sound like an ad or a bot. Return strict JSON array: `[{ title, subreddit, url, why_relevant, draft_reply }]`.';

interface RedditCandidatePost {
  title: string;
  link: string;
  author: string;
  subreddit: string;
  pubDate: string;
  content: string;
}

interface SelectedRedditLead {
  title: string;
  subreddit: string;
  url: string;
  why_relevant: string;
  draft_reply: string;
}

function mapPullpushSubmissions(items: any[]): RedditCandidatePost[] {
  const posts: RedditCandidatePost[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title || '').trim();
    const permalink = typeof item.permalink === 'string' ? item.permalink.trim() : '';
    const link = permalink
      ? `https://www.reddit.com${permalink.startsWith('/') ? permalink : `/${permalink}`}`
      : String(item.full_link || item.url || '').trim();

    if (!title || !link) continue;

    const createdUtc = Number(item.created_utc);
    const pubDate =
      Number.isFinite(createdUtc) && createdUtc > 0
        ? new Date(createdUtc * 1000).toISOString()
        : '';

    const rawSelftext = typeof item.selftext === 'string' ? item.selftext : '';
    const content = rawSelftext.replace(/\s+/g, ' ').trim().slice(0, 500);

    posts.push({
      title,
      link,
      subreddit: String(item.subreddit || 'reddit').trim(),
      author: String(item.author || 'unknown').trim(),
      pubDate,
      content,
    });
  }

  return posts;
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
                Filtered by Gemini from public Reddit feeds over the past 72 hours with value-first reply drafts ready to review and post manually.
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

async function selectLeadsWithGemini(candidates: RedditCandidatePost[]): Promise<SelectedRedditLead[]> {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENAI_API_KEY ||
    '';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const model = 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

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
          parts: [
            {
              text: `Here are the candidate Reddit posts from the past 72 hours as JSON:\n\n${JSON.stringify(
                candidates.slice(0, 40)
              )}\n\nReturn ONLY a strict JSON array of 0 to 5 selected items matching: [{ "title": string, "subreddit": string, "url": string, "why_relevant": string, "draft_reply": string }]. If none are genuinely relevant, return [].`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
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

  const cleanedJson = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleanedJson);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter(
      (item: any) =>
        item &&
        typeof item.title === 'string' &&
        typeof item.url === 'string' &&
        typeof item.draft_reply === 'string' &&
        item.title.trim().length > 0 &&
        item.url.trim().startsWith('http')
    )
    .slice(0, 5)
    .map((item: any) => ({
      title: String(item.title).trim(),
      subreddit: String(item.subreddit || 'reddit').trim().replace(/^r\//i, ''),
      url: String(item.url).trim(),
      why_relevant: String(item.why_relevant || 'Relevant local business review discussion.').trim(),
      draft_reply: String(item.draft_reply).trim(),
    }));
}

export async function GET(request: NextRequest) {
  // 1. Verify CRON_SECRET Bearer authorization
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 2. Query Pullpush public Reddit search JSON API gracefully per keyword batch
    const now = Date.now();
    const afterUnix = Math.floor((now - MAX_AGE_MS) / 1000);

    const feedStatuses: Array<{
      url: string;
      httpStatus: number | null;
      rawEntriesCount: number;
      error: string | null;
    }> = [];

    const feedUrls = SEARCH_KEYWORDS.map((keyword) => {
      const params = new URLSearchParams({
        q: keyword,
        subreddit: TARGET_SUBREDDITS,
        size: '25',
        sort: 'desc',
        sort_type: 'created_utc',
        after: String(afterUnix),
      });
      return `${PULLPUSH_ENDPOINT}?${params.toString()}`;
    });

    const feedResults = await Promise.all(
      feedUrls.map(async (feedUrl) => {
        try {
          const res = await fetch(feedUrl, {
            headers: {
              'User-Agent': 'RatingPulseScout/1.0 (read-only digest)',
              Accept: 'application/json',
            },
            cache: 'no-store',
          });

          if (!res.ok) {
            console.warn(`[RedditScout] Pullpush returned HTTP ${res.status}:`, feedUrl);
            feedStatuses.push({
              url: feedUrl,
              httpStatus: res.status,
              rawEntriesCount: 0,
              error: `HTTP ${res.status}`,
            });
            return [] as RedditCandidatePost[];
          }

          const json = await res.json();
          const rawItems = Array.isArray(json?.data) ? json.data : [];
          const parsed = mapPullpushSubmissions(rawItems);
          feedStatuses.push({
            url: feedUrl,
            httpStatus: res.status,
            rawEntriesCount: parsed.length,
            error: null,
          });
          return parsed;
        } catch (fetchErr: any) {
          console.warn('[RedditScout] Pullpush fetch failed gracefully:', fetchErr);
          feedStatuses.push({
            url: feedUrl,
            httpStatus: null,
            rawEntriesCount: 0,
            error: fetchErr?.message || 'Fetch error',
          });
          return [] as RedditCandidatePost[];
        }
      })
    );

    const allPosts: RedditCandidatePost[] = feedResults.flat();

    // 3. Deduplicate by link and filter to the last 72 hours
    const seenLinks = new Set<string>();
    const recentCandidates: RedditCandidatePost[] = [];

    for (const post of allPosts) {
      const normalizedLink = post.link.split('?')[0].replace(/\/+$/, '');
      if (seenLinks.has(normalizedLink)) continue;

      if (post.pubDate) {
        const publishedMs = new Date(post.pubDate).getTime();
        if (!isNaN(publishedMs) && now - publishedMs > MAX_AGE_MS) {
          continue;
        }
      }

      seenLinks.add(normalizedLink);
      recentCandidates.push(post);
    }

    const afterDateFilterCount = recentCandidates.length;
    const geminiInputCount = Math.min(afterDateFilterCount, 40);

    if (recentCandidates.length === 0) {
      return NextResponse.json({
        status: 'ok',
        found: 0,
        feedStatuses,
        afterDateFilterCount,
        geminiInputCount: 0,
      });
    }

    // 4. Filter top 3–5 relevant threads & draft replies via Gemini
    const selectedPosts = await selectLeadsWithGemini(recentCandidates);

    if (selectedPosts.length === 0) {
      return NextResponse.json({
        status: 'ok',
        found: 0,
        feedStatuses,
        afterDateFilterCount,
        geminiInputCount,
      });
    }

    // 5. Send single HTML digest email via existing Resend client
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

    return NextResponse.json({
      status: 'ok',
      found: selectedPosts.length,
      feedStatuses,
      afterDateFilterCount,
      geminiInputCount,
    });
  } catch (err: any) {
    console.error('[RedditScout] Unexpected error:', err);
    return NextResponse.json(
      { status: 'error', error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
