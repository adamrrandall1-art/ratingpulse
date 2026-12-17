export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { getResendClient, resendFromEmail } from '@/lib/resend';

const RECIPIENT_EMAIL = 'adam@ratingpulse.co';

const GEMINI_SYSTEM_INSTRUCTION =
  'You are an executive IT recruiting scout. Use Google Search grounding to find real, recent public posts or profiles (past 30–60 days) on LinkedIn posts (site:linkedin.com/posts), Reddit (site:reddit.com), Hacker News (site:news.ycombinator.com), or public portfolios/bios from people actively looking for work or open to work as a Project Manager, Program Manager, Scrum Master, IT PM, or Delivery Manager with background in banking, fintech, financial services, credit union, or wealth management (open to remote, hybrid, or relocating in the US). Skip company job listings and recruiter ads. Return the closest 3–5 real public posts or profiles you find—do not return an empty array if partial matches exist; just note which criteria match and which don\'t. For each candidate, include `banking_experience` summarizing any banking/fintech/financial services background mentioned, and write a short, warm 3-sentence recruiter message (`draft_outreach`) referencing their specific background. Return ONLY a raw JSON array (no markdown code fences, no extra prose): `[{"name_or_handle": "...", "source": "...", "url": "...", "role_summary": "...", "banking_experience": "...", "why_match": "...", "draft_outreach": "..."}]`.';

interface SelectedCandidate {
  name_or_handle: string;
  source: string;
  url: string;
  role_summary: string;
  banking_experience: string;
  why_match: string;
  draft_outreach: string;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildDigestHtml(candidates: SelectedCandidate[]): string {
  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const cards = candidates
    .map((candidate, idx) => {
      const safeName = escapeHtml(candidate.name_or_handle);
      const safeSource = escapeHtml(candidate.source || 'Web');
      const safeUrl = escapeHtml(candidate.url);
      const safeRole = escapeHtml(candidate.role_summary);
      const safeBanking = escapeHtml(candidate.banking_experience);
      const safeWhy = escapeHtml(candidate.why_match);
      const safeOutreach = escapeHtml(candidate.draft_outreach).replace(/\n/g, '<br />');

      return `
        <tr>
          <td style="padding: 0 0 20px 0;">
            <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px;">
              <tr>
                <td style="padding: 20px;">
                  <div style="margin: 0 0 8px 0;">
                    <span style="display: inline-block; background-color: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; border-radius: 999px; font-size: 11px; font-weight: 700; padding: 3px 10px;">
                      ${safeSource}
                    </span>
                    <span style="font-size: 11px; color: #64748b; margin-left: 8px; font-weight: 600;">
                      Candidate #${idx + 1}
                    </span>
                  </div>
                  <h2 style="margin: 0 0 6px 0; font-size: 16px; line-height: 1.4; color: #0f172a;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #0f172a; text-decoration: none;">
                      ${safeName}
                    </a>
                  </h2>
                  <p style="margin: 0 0 8px 0; font-size: 13px; line-height: 1.5; color: #334155;">
                    <strong style="color: #0f172a;">Role Summary:</strong> ${safeRole}
                  </p>
                  <p style="margin: 0 0 8px 0; font-size: 13px; line-height: 1.5; color: #1e3a8a; background-color: #eff6ff; border: 1px solid #dbeafe; border-radius: 8px; padding: 10px 12px;">
                    <strong style="color: #1d4ed8;">Banking / Financial Services Experience:</strong> ${safeBanking}
                  </p>
                  <p style="margin: 0 0 12px 0; font-size: 13px; line-height: 1.5; color: #475569;">
                    <strong style="color: #0f172a;">Why it matched:</strong> ${safeWhy}
                  </p>
                  <p style="margin: 0 0 14px 0; font-size: 13px;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #2563eb; font-weight: 700; text-decoration: underline;">
                      View Public Post &rarr;
                    </a>
                  </p>
                  <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 3px solid #2563eb; border-radius: 8px; padding: 14px; font-size: 13px; line-height: 1.6; color: #1e293b;">
                    <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: #64748b; margin-bottom: 6px;">
                      Draft Recruiter Outreach
                    </div>
                    <div>${safeOutreach}</div>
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
  <title>Daily Candidate Scout (Test)</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 640px; margin: 0 auto;">
    <tr>
      <td style="padding: 0 0 20px 0;">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #2563eb; border-radius: 14px;">
          <tr>
            <td style="padding: 24px;">
              <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #bfdbfe; margin-bottom: 6px;">
                Daily Candidate Scout (Test) &bull; ${escapeHtml(dateLabel)}
              </div>
              <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #ffffff; line-height: 1.25;">
                ${candidates.length} Remote (US) IT PM ${candidates.length === 1 ? 'Candidate' : 'Candidates'} — Banking Preferred
              </h1>
              <p style="margin: 8px 0 0 0; font-size: 13px; color: #dbeafe; line-height: 1.5;">
                Discovered via Gemini with Google Search grounding from recent public LinkedIn, Reddit, Hacker News, and portfolio posts (past 30–60 days).
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    ${cards}
    <tr>
      <td style="padding: 8px 4px 0 4px; text-align: center; font-size: 11px; color: #64748b;">
        Read-only automated candidate scout &bull; No outreach is sent automatically
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function extractJsonArray(rawText: string): any[] {
  const match = rawText.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function discoverCandidatesWithGeminiSearch(): Promise<{
  candidates: SelectedCandidate[];
  rawLength: number;
}> {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENAI_API_KEY ||
    '';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const todayIso = new Date().toISOString().split('T')[0];
  const ai = new GoogleGenAI({ apiKey });

  const userPrompt = `Today is ${todayIso}. Use Google Search to search public web sources (site:linkedin.com/posts, site:reddit.com, site:news.ycombinator.com, or public portfolios/bios) for recent posts (past 30–60 days) from people actively looking for work or open to new roles matching:
- Role: Project Manager, Program Manager, Scrum Master, IT PM, or Delivery Manager
- Industry: banking, fintech, financial services, credit union, or wealth management
- Open to: remote, hybrid, or relocating (US)

Skip company job listings—only include real individuals seeking roles or open to work, with real URLs returned by search.
Return the closest 3–5 real public posts or profiles you find—do not return an empty array if partial matches exist; just note which criteria match and which don't in \`why_match\`.
For each match:
- \`banking_experience\`: summarize any banking, fintech, financial services, credit union, or wealth management background mentioned
- \`draft_outreach\`: a short, warm 3-sentence recruiter message referencing their specific background

Return ONLY a strict JSON array with no markdown fences or extra text:
[{ "name_or_handle": string, "source": string, "url": string, "role_summary": string, "banking_experience": string, "why_match": string, "draft_outreach": string }]`;

  const modelsToTry = ['gemini-3.8-flash', 'gemini-2.5-flash'];
  let rawText = '';
  let lastError: any = null;

  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: GEMINI_SYSTEM_INSTRUCTION,
          tools: [{ googleSearch: {} }],
          temperature: 0.4,
        },
      });
      rawText = (response.text || '').trim();
      lastError = null;
      break;
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || '');
      if (msg.includes('404') || msg.includes('NOT_FOUND')) {
        console.warn(`[CandidateScout] Model ${model} returned 404, trying fallback...`);
        continue;
      }
      throw err;
    }
  }

  if (lastError) {
    throw lastError;
  }

  console.log('[CandidateScout] Raw:', rawText);

  const parsed = extractJsonArray(rawText);

  const seenUrls = new Set<string>();
  const candidates: SelectedCandidate[] = [];

  for (const item of parsed) {
    if (
      !item ||
      typeof item.name_or_handle !== 'string' ||
      typeof item.url !== 'string' ||
      typeof item.draft_outreach !== 'string'
    ) {
      continue;
    }

    const nameOrHandle = item.name_or_handle.trim();
    const url = item.url.trim();
    const draftOutreach = item.draft_outreach.trim();
    if (!nameOrHandle || !url.startsWith('http') || !draftOutreach) continue;

    const normalizedUrl = url.split('?')[0].replace(/\/+$/, '');
    if (seenUrls.has(normalizedUrl)) continue;
    seenUrls.add(normalizedUrl);

    candidates.push({
      name_or_handle: nameOrHandle,
      source: String(item.source || 'Web').trim(),
      url,
      role_summary: String(item.role_summary || 'IT Project Manager').trim(),
      banking_experience: String(
        item.banking_experience || 'Not explicitly mentioned in post.'
      ).trim(),
      why_match: String(item.why_match || 'Matches Remote (US) IT Project Manager profile.').trim(),
      draft_outreach: draftOutreach,
    });

    if (candidates.length >= 5) break;
  }

  return { candidates, rawLength: rawText.length };
}

export async function GET(request: NextRequest) {
  // 1. Verify CRON_SECRET Bearer authorization
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 2. Discover & filter top 3–5 matching candidates via Gemini with Google Search grounding
    const { candidates: selectedCandidates, rawLength } =
      await discoverCandidatesWithGeminiSearch();

    if (selectedCandidates.length === 0) {
      return NextResponse.json({ status: 'ok', found: 0, rawLength });
    }

    // 3. Send single HTML digest email via existing Resend client
    const resend = getResendClient();
    if (!resend) {
      return NextResponse.json(
        { status: 'error', message: 'Resend client is not configured (RESEND_API_KEY missing)' },
        { status: 500 }
      );
    }

    const subject = 'Daily Candidate Scout (Test)';
    const html = buildDigestHtml(selectedCandidates);

    const { error: emailError } = await resend.emails.send({
      from: `RatingPulse Scout <${resendFromEmail}>`,
      to: [RECIPIENT_EMAIL],
      subject,
      html,
    });

    if (emailError) {
      console.error('[CandidateScout] Resend email error:', emailError);
      return NextResponse.json(
        { status: 'error', message: emailError.message || 'Failed to send digest email' },
        { status: 500 }
      );
    }

    return NextResponse.json({ status: 'ok', found: selectedCandidates.length, rawLength });
  } catch (error: any) {
    console.error('[CandidateScout] Unexpected error:', error);
    return NextResponse.json(
      { status: 'error', message: error?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
