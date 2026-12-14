"""Generate public profile cards using the authenticated GitHub CLI."""
import json
import subprocess
import sys
from collections import Counter
from html import escape
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "assets"
STATS_QUERY = """
{
  prs: search(type: ISSUE, query: "author:78percent is:pr is:public") { issueCount }
  issues: search(type: ISSUE, query: "author:78percent is:issue is:public") { issueCount }
  user(login:"78percent") {
    id
    contributionsCollection { contributionYears }
  }
}
"""

YEAR_QUERY = """
query($start: DateTime!, $end: DateTime!) {
  user(login:"78percent") {
    contributionsCollection(from:$start, to:$end) {
      commits: commitContributionsByRepository(maxRepositories:100) {
        repository { ...Repo }
        contributions { totalCount }
      }
      issues: issueContributionsByRepository(maxRepositories:100) { repository { ...Repo } }
      prs: pullRequestContributionsByRepository(maxRepositories:100) { repository { ...Repo } }
      reviews: pullRequestReviewContributionsByRepository(maxRepositories:100) { repository { ...Repo } }
    }
  }
}
fragment Repo on Repository { id isPrivate owner { id } }
"""

REPOS_QUERY = """
query($endCursor: String) {
  user(login:"78percent") {
    repositories(first:50, after:$endCursor, privacy:PUBLIC, ownerAffiliations:[OWNER], isFork:false) {
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        languages(first:100, orderBy:{field:SIZE, direction:DESC}) {
          edges { size node { name color } }
        }
      }
    }
  }
}
"""


def graphql(query, **variables):
    args = ["gh", "api", "graphql", "-f", f"query={query}"]
    for key, value in variables.items():
        args += ["-f", f"{key}={value}"]
    return json.loads(subprocess.check_output(args))["data"]


def lifetime_stats(user):
    commits = 0
    external_repos = set()
    for year in user["contributionsCollection"]["contributionYears"]:
        data = graphql(YEAR_QUERY, start=f"{year}-01-01T00:00:00Z", end=f"{year}-12-31T23:59:59Z")
        for kind, groups in data["user"]["contributionsCollection"].items():
            if len(groups) == 100:
                print(
                    f"::warning::{year} {kind} reached GitHub's 100-repository limit",
                    file=sys.stderr,
                )
            for group in groups:
                repo = group["repository"]
                if repo["isPrivate"]:
                    continue
                if kind == "commits":
                    commits += group["contributions"]["totalCount"]
                if repo["owner"]["id"] != user["id"]:
                    external_repos.add(repo["id"])
    return commits, len(external_repos)


def fetch():
    data = graphql(STATS_QUERY)
    user = data["user"]
    repos = []
    cursor = None
    while True:
        page = graphql(REPOS_QUERY, **({"endCursor": cursor} if cursor else {}))["user"]["repositories"]
        repos.extend(page["nodes"])
        if not page["pageInfo"]["hasNextPage"]:
            break
        cursor = page["pageInfo"]["endCursor"]

    commits, contributed_to = lifetime_stats(user)
    stats = [
        sum(repo["stargazerCount"] for repo in repos),
        commits,
        data["prs"]["issueCount"],
        data["issues"]["issueCount"],
        contributed_to,
    ]
    sizes = Counter()
    for repo in repos:
        for edge in repo["languages"]["edges"]:
            lang = edge["node"]
            sizes[lang["name"], lang["color"] or "#768390"] += edge["size"]
    return stats, sizes.most_common(6)


def card(width, title, body):
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="180" role="img">
<title>{title}</title>
<rect x=".5" y=".5" width="{width-1}" height="179" rx="5" fill="#22272e" stroke="#444c56"/>
<g font-family="Segoe UI, Arial, sans-serif" font-size="13" fill="#adbac7">
<text x="23" y="32" font-size="17" font-weight="600" fill="#539bf5">{title}</text>
{body.rstrip()}
</g>
</svg>
"""


def stats_card(values):
    rows = [
        ("Total Stars Earned", "M8 1l2 5 5 .5-4 3.5 1 5-4-2.5L4 15l1-5-4-3.5L6 6Z"),
        ("Total Commits", "M2 7a6 6 0 1 1 1 5M2 3v4h4M8 4v4l3 2"),
        ("Total PRs", "M4 6v5M8 4h3q2 0 2 2v5M10 2L8 4l2 2M4 2a2 2 0 1 0 .01 0M4 11a2 2 0 1 0 .01 0M13 11a2 2 0 1 0 .01 0"),
        ("Total Issues", "M8 1a7 7 0 1 0 .01 0M8 7a1 1 0 1 0 .01 0"),
        ("Contributed to", "M3 13V3q0-2 2-2h8v10H5a2 2 0 0 0 0 4M13 11v4h-2M7 12v3l1-1 1 1v-3"),
    ]
    body = ""
    for i, ((label, path), value) in enumerate(zip(rows, values, strict=True)):
        body += f"""<g transform="translate(23 {63+i*23})" font-weight="600">
<path transform="translate(0 -13)" d="{path}" fill="none" stroke="#539bf5" stroke-width="1.4" stroke-linejoin="round"/>
<text x="23">{label}:</text><text x="235" text-anchor="end">{value}</text>
</g>
"""
    return card(281, "78percent's GitHub Stats", body)


def languages_card(languages):
    total = sum(size for _, size in languages)
    bars = labels = ""
    if total:
        cum = 0
        start = 0.0
        for i, ((name, color), size) in enumerate(languages):
            cum += size
            end = round(272 * cum / total, 3)
            width = round(end - start, 3)
            fill = escape(color)
            bars += f'<rect x="{start:.3f}" width="{width:.3f}" height="9" fill="{fill}"/>\n'
            start = end
            x, y = 28 + 144 * (i // 3), 93 + 26 * (i % 3)
            label = name if len(name) <= 13 else name[:12] + "…"
            labels += f'<circle cx="{x}" cy="{y-4}" r="5" fill="{fill}"/>'
            labels += f'<text x="{x+11}" y="{y}" font-size="12">{escape(label)} {size / total:.2%}</text>\n'
    body = f'<svg shape-rendering="crispEdges" x="23" y="53" width="272" height="9">{bars}</svg>\n{labels}'
    return card(318, "Most Used Languages", body)


def update():
    stats, languages = fetch()
    ASSETS.mkdir(exist_ok=True)
    for name, svg in [("stats", stats_card(stats)), ("languages", languages_card(languages))]:
        path = ASSETS / f"{name}.svg"
        if not path.exists() or path.read_text(encoding="utf-8") != svg:
            path.write_text(svg, encoding="utf-8", newline="\n")
            print(f"Updated {path.name}")


if __name__ == "__main__":
    update()
