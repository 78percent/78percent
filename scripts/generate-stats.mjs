import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || '78percent';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

if (!TOKEN) {
  console.error('Missing GITHUB_TOKEN or GH_TOKEN environment variable.');
  process.exit(1);
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    repositoriesContributedTo(contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) {
      totalCount
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatUtc8Now() {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi} UTC+8`;
}

async function fetchStats() {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': `${USERNAME}-profile-stats`,
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const payload = await res.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  const user = payload.data?.user;
  if (!user) {
    throw new Error(`User "${USERNAME}" not found.`);
  }

  const repos = user.repositories?.nodes || [];
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);
  const totalCommits =
    (user.contributionsCollection?.totalCommitContributions || 0) +
    (user.contributionsCollection?.restrictedContributionsCount || 0);
  const totalPRs = user.pullRequests?.totalCount || 0;
  const totalIssues = user.issues?.totalCount || 0;
  const contributedTo = user.repositoriesContributedTo?.totalCount || 0;

  const langMap = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name) continue;
      const prev = langMap.get(name) || { name, color: edge.node?.color || '#858585', size: 0 };
      prev.size += edge.size || 0;
      if (edge.node?.color) prev.color = edge.node.color;
      langMap.set(name, prev);
    }
  }

  const topLangs = [...langMap.values()]
    .filter((item) => item.size > 0)
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);

  const totalLangBytes = topLangs.reduce((sum, item) => sum + item.size, 0) || 1;
  const languages = topLangs.map((item) => ({
    ...item,
    pct: (item.size / totalLangBytes) * 100,
  }));

  return {
    totalStars,
    totalCommits,
    totalPRs,
    totalIssues,
    contributedTo,
    languages,
    updatedAt: formatUtc8Now(),
  };
}

function renderStatsSvg(stats) {
  const rows = [
    {
      label: 'Total Stars Earned:',
      value: stats.totalStars,
      icon: 'M8 .25a.75.75 0 01.673.418l1.882 3.815 4.21.612a.75.75 0 01.416 1.279l-3.046 2.97.719 4.192a.75.75 0 01-1.088.791L8 12.347l-3.766 1.98a.75.75 0 01-1.088-.79l.72-4.194L.818 6.374a.75.75 0 01.416-1.28l4.21-.611L7.327.668A.75.75 0 018 .25zm0 2.445L6.615 5.5a.75.75 0 01-.564.41l-3.097.45 2.24 2.184a.75.75 0 01.216.664l-.528 3.084 2.769-1.456a.75.75 0 01.698 0l2.77 1.456-.53-3.084a.75.75 0 01.216-.664l2.24-2.183-3.096-.45a.75.75 0 01-.564-.41L8 2.694v.001z',
    },
    {
      label: 'Total Commits (last year):',
      value: stats.totalCommits,
      icon: 'M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z',
    },
    {
      label: 'Total PRs:',
      value: stats.totalPRs,
      icon: 'M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z',
    },
    {
      label: 'Total Issues:',
      value: stats.totalIssues,
      icon: 'M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8zm9 3a1 1 0 11-2 0 1 1 0 012 0zm-.25-6.25a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5z',
    },
    {
      label: 'Contributed to (last year):',
      value: stats.contributedTo,
      icon: 'M2 2.5A2.5 2.5 0 014.5 0h8.75a.75.75 0 01.75.75v12.5a.75.75 0 01-.75.75h-2.5a.75.75 0 110-1.5h1.75v-2h-8a1 1 0 00-.714 1.7.75.75 0 01-1.072 1.05A2.495 2.495 0 012 11.5v-9zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 011-1h8zM5 12.25v3.25a.25.25 0 00.4.2l1.45-1.087a.25.25 0 01.3 0L8.6 15.7a.25.25 0 00.4-.2v-3.25a.25.25 0 00-.25-.25h-3.5a.25.25 0 00-.25.25z',
    },
  ];

  const rowsXml = rows
    .map(
      (row, idx) => `
    <g transform="translate(25, ${idx * 25})">
      <svg class="icon" viewBox="0 0 16 16" width="16" height="16">
        <path fill-rule="evenodd" d="${row.icon}"/>
      </svg>
      <text class="stat bold" x="25" y="12.5">${escapeXml(row.label)}</text>
      <text class="stat bold" x="225" y="12.5">${escapeXml(row.value)}</text>
    </g>`
    )
    .join('');

  return `<svg width="310" height="205" viewBox="0 0 310 205" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="titleId descId">
  <title id="titleId">${escapeXml(USERNAME)}&apos;s GitHub Stats</title>
  <desc id="descId">Stars: ${stats.totalStars}, Commits: ${stats.totalCommits}, PRs: ${stats.totalPRs}, Issues: ${stats.totalIssues}, Contributed to: ${stats.contributedTo}</desc>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: #539bf5; }
    .stat { font: 600 14px 'Segoe UI', Ubuntu, "Helvetica Neue", Sans-Serif; fill: #ADBAC7; }
    .bold { font-weight: 700; }
    .icon { fill: #539bf5; }
    .meta { font: 400 10px 'Segoe UI', Ubuntu, Sans-Serif; fill: #768390; }
  </style>
  <rect x="0.5" y="0.5" rx="4.5" width="309" height="204" fill="#24292F" stroke="#373E47"/>
  <g transform="translate(25, 35)">
    <text x="0" y="0" class="header">${escapeXml(USERNAME)}&apos;s GitHub Stats</text>
  </g>
  <g transform="translate(274, 21)" opacity="0.75">
    <svg viewBox="0 0 16 16" width="14" height="14" fill="#768390">
      <path fill-rule="evenodd" d="M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z"/>
    </svg>
  </g>
  <g transform="translate(0, 55)">${rowsXml}
  </g>
  <text x="285" y="193" text-anchor="end" class="meta">Updated ${escapeXml(stats.updatedAt)}</text>
</svg>
`;
}

function renderTopLangsSvg(stats) {
  const barWidth = 250;
  let cursor = 0;
  const progressRects = stats.languages
    .map((lang) => {
      const w = (lang.pct / 100) * barWidth;
      const rect = `<rect mask="url(#rect-mask)" x="${cursor.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="8" fill="${escapeXml(lang.color)}"/>`;
      cursor += w;
      return rect;
    })
    .join('\n      ');

  const leftCol = stats.languages.slice(0, 3);
  const rightCol = stats.languages.slice(3, 6);

  const renderCol = (items, offsetX) =>
    items
      .map(
        (lang, idx) => `
      <g transform="translate(${offsetX}, ${idx * 25})">
        <circle cx="5" cy="6" r="5" fill="${escapeXml(lang.color)}"/>
        <text x="15" y="10" class="lang-name">${escapeXml(lang.name)} ${lang.pct.toFixed(2)}%</text>
      </g>`
      )
      .join('');

  return `<svg width="300" height="175" viewBox="0 0 300 175" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="titleId">
  <title id="titleId">Most Used Languages</title>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: #539bf5; }
    .lang-name { font: 400 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: #ADBAC7; }
    .meta { font: 400 10px 'Segoe UI', Ubuntu, Sans-Serif; fill: #768390; }
  </style>
  <rect x="0.5" y="0.5" rx="4.5" width="299" height="174" fill="#24292F" stroke="#373E47"/>
  <g transform="translate(25, 35)">
    <text x="0" y="0" class="header">Most Used Languages</text>
  </g>
  <g transform="translate(264, 21)" opacity="0.75">
    <svg viewBox="0 0 16 16" width="14" height="14" fill="#768390">
      <path fill-rule="evenodd" d="M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z"/>
    </svg>
  </g>
  <g transform="translate(25, 55)">
    <mask id="rect-mask">
      <rect x="0" y="0" width="${barWidth}" height="8" fill="white" rx="5"/>
    </mask>
    ${progressRects}
    <g transform="translate(0, 25)">${renderCol(leftCol, 0)}${renderCol(rightCol, 140)}
    </g>
  </g>
  <text x="275" y="163" text-anchor="end" class="meta">Updated ${escapeXml(stats.updatedAt)}</text>
</svg>
`;
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = path.join(repoRoot, 'assets');

const stats = await fetchStats();
await mkdir(assetsDir, { recursive: true });
await writeFile(path.join(assetsDir, 'stats.svg'), renderStatsSvg(stats), 'utf8');
await writeFile(path.join(assetsDir, 'top-langs.svg'), renderTopLangsSvg(stats), 'utf8');

console.log('Generated assets/stats.svg and assets/top-langs.svg:', {
  totalStars: stats.totalStars,
  totalCommits: stats.totalCommits,
  totalPRs: stats.totalPRs,
  totalIssues: stats.totalIssues,
  contributedTo: stats.contributedTo,
  topLangs: stats.languages.map((l) => `${l.name} ${l.pct.toFixed(1)}%`),
});
